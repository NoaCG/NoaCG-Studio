// gate: none - lists and waits for this machine's browser jobs, the queue wrapper; meaningless on a runner
// measures: none - it reports whether a browser-driving run is in flight rather than measuring a set, so zero runs is the answer that grants the caller permission to start, not a resolution that came back empty
// guards: scripts/command-match.mjs
//
// WHO ELSE IS RUNNING PLAYWRIGHT RIGHT NOW - across every checkout of this repo on this machine.
//
// WHY THIS EXISTS. Several worktrees are normally live at once (scripts/worktree-activity.mjs
// exists for exactly that), and each one's Playwright config asks for 4 workers. Two sessions
// deciding to run their suites in the same minute therefore asks the box for EIGHT parallel
// browser workers plus two Vite servers - measured on a Ryzen 7 5800H / 16 GB laptop as 34
// live `chrome-headless-shell` processes, 93% CPU and under 2 GB of free RAM. Neither run is
// wrong; the collision is. Nobody chose it, and nobody could see it: each session only knows
// about its own checkout, and the dev-port registry deliberately keeps them off each other's
// ports, so the usual "port is busy" signal never fires.
//
// WHAT THIS IS NOT. It is not a lock file. A lock has to be released, and the thing holding it
// is a shell command that can be killed, time out, or be interrupted mid-run - so a stale lock
// would block every future run until someone deleted it by hand. Instead we ask the OS what is
// actually running. That answer is self-cleaning by construction: a killed run stops being
// reported the moment its process is gone.
//
// WHAT COUNTS AS A RUN. The top-level Playwright CLI (`@playwright/test/cli.js test ...`), one
// per run, whatever config or spec list it was given. Worker processes and browser shells are
// deliberately NOT counted: they are children of that CLI, so counting them would report one
// run many times, and a lingering browser without its CLI is an orphan (see --orphans), not a
// run in progress.
//
// CLI:
//   node scripts/e2e-runs.mjs            list active runs; exit 1 if any, 0 if none
//   node scripts/e2e-runs.mjs --json     the same as one machine-readable object
//   node scripts/e2e-runs.mjs --wait     block until no run is active, then exit 0
//   node scripts/e2e-runs.mjs --diagnose [--json]  sample advisory holder evidence (5 seconds)
//   node scripts/e2e-runs.mjs --orphans  list browser/worker processes and DEV SERVERS with no
//                                        live CLI to belong to
//   node scripts/e2e-runs.mjs --kill-orphans   close them, freeing the RAM and the e2e port

import { spawnSync } from 'node:child_process';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SWEEP_SCRIPTS, isPlanOnly } from './command-match.mjs';
import { slotPortOf } from './port-registry.mjs';
import { listProcesses } from './windows-processes.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Absolute path with forward slashes, so paths compare across Windows/posix spellings. */
function normalize(path) {
  return resolve(path).replaceAll('\\', '/');
}

/** A process table by pid - what every walk up or down the tree starts from. */
function indexByPid(processes) {
  return new Map(processes.map((entry) => [entry.pid, entry]));
}

/** Case-insensitive checkout-path equality (Windows filesystems are case-insensitive). */
export function sameRoot(a, b) {
  return normalize(a).toLowerCase() === normalize(b).toLowerCase();
}

/**
 * Is `path` the root itself or somewhere inside it?
 *
 * Equality is not enough wherever a path was recorded from a working DIRECTORY rather than
 * chosen: a command run in `<worktree>/cli` records that, and asking "is this worktree's" with
 * `sameRoot` answers no. The trailing separator is what keeps `...-2` from reading as inside
 * `...`, the same shape `orphanedDevServers` uses to keep a worktree under its own repo.
 */
export function withinRoot(path, root) {
  if (!path || !root) return false;
  const here = normalize(root).toLowerCase();
  const at = normalize(path).toLowerCase();
  return at === here || at.startsWith(`${here}/`);
}

/**
 * Every node process on this machine, as `{ pid, command, startedAt }`.
 *
 * Node has no portable process list, so this shells out. Windows is the primary platform here
 * and `Get-CimInstance` is the only reliable source of a full command line on it (`tasklist`
 * truncates and `wmic` is deprecated); everything else gets `ps`. A failure returns an EMPTY
 * list, which makes every caller fail OPEN - a guard that cannot see the machine must not be
 * able to block a legitimate test run.
 */
export function nodeProcesses() {
  return process.platform === 'win32' ? windowsNodeProcesses() : posixNodeProcesses();
}

function windowsNodeProcesses() {
  // ConvertTo-Json collapses a single result to an object rather than an array, so force one.
  const script =
    "@(Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | " +
    'Select-Object ProcessId,ParentProcessId,CommandLine,CreationDate) | ConvertTo-Json -Depth 3 -Compress';
  const res = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
  });
  if (res.status !== 0 || !res.stdout?.trim()) return [];
  let rows;
  try {
    rows = JSON.parse(res.stdout);
  } catch {
    return [];
  }
  return (Array.isArray(rows) ? rows : [rows])
    .filter((r) => typeof r?.CommandLine === 'string')
    .map((r) => ({
      pid: Number(r.ProcessId),
      ppid: Number(r.ParentProcessId),
      command: r.CommandLine,
      // CIM dates arrive as \/Date(1754472000000)\/ through ConvertTo-Json.
      startedAt: msFromCimDate(r.CreationDate),
    }));
}

function msFromCimDate(value) {
  const match = typeof value === 'string' ? /\/Date\((\d+)\)\//.exec(value) : null;
  return match ? Number(match[1]) : null;
}

function posixNodeProcesses() {
  const res = spawnSync('ps', ['-eo', 'pid=,ppid=,etimes=,args='], { encoding: 'utf8', windowsHide: true });
  if (res.status !== 0 || !res.stdout) return [];
  return res.stdout
    .split('\n')
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .filter(Boolean)
    .filter(([, , , , args]) => /(^|[/\\])node(\.exe)?\s/.test(`${args} `))
    .map(([, pid, ppid, etimes, args]) => ({
      pid: Number(pid),
      ppid: Number(ppid),
      command: args,
      startedAt: Date.now() - Number(etimes) * 1000,
    }));
}

/**
 * EVERY process on this machine, as `{ pid, ppid, name, command, createdMs, cpuSeconds, ... }` -
 * not only node ones. The shared `listProcesses` (windows-processes.mjs), failing OPEN: a list
 * that could not be read is an empty table, which every caller here reads as "unknown".
 *
 * `nodeProcesses` is enough to find runs, because a run IS a node process. Finding whether a dev
 * server still has an OWNER is not: its chain runs through `cmd.exe` shims, so a node-only table
 * shows a broken chain for a perfectly healthy server. The orphan check, the holder diagnostics and
 * the Codex reaper (`codex-rescue.mjs`, before every delegation launch) read it, so keep it cheap.
 *
 * Windows only, like `browserShells`. On POSIX an orphaned process is REPARENTED to init rather
 * than left with a dead parent, so its callers' "the chain ended in a dead parent" never fires
 * there. The dev-server check reads `posixProcesses` instead and asks a POSIX question of it.
 */
export function allProcesses({ list = listProcesses } = {}) {
  // 10 s: a diagnostic must answer unknown if the OS query stalls.
  const listed = list({ timeoutMs: 10_000, cwd: false });
  return listed.ok ? listed.processes : [];
}

/** The top-level Playwright test CLI - one process per run, whatever config it was handed. */
const RUNNER = /@playwright[/\\]+test[/\\]+cli\.js["']?\s+.*\btest\b/;

/**
 * A running catalog sweep or bench - the other things in this repo that drive a real browser,
 * and therefore compete for the same memory an e2e run needs. The suite is not only in
 * competition with ITSELF: a sweep and a Playwright run are the same workload wearing different
 * names, a dev server plus a pile of headless Chromium, on a box measured to run out of memory
 * at around six browser workers.
 *
 * The list of scripts comes from `scripts/command-match.mjs`, which the guard hook also uses to
 * recognise the COMMAND that starts one. Two copies of that fact would drift, and a sweep known
 * to one side and not the other is a silent hole - refused when you try to start it while the
 * detector calls the machine idle, or the reverse.
 */
const SWEEP = new RegExp(`scripts[/\\\\]+(${SWEEP_SCRIPTS})\\.mjs`);

/** A worker or browser spawned BY a run. Never counted as a run; used only by --orphans. */
const WORKER = /playwright[/\\]+lib[/\\]+worker[/\\]+workerProcessEntry\.js/;

/**
 * The checkout a Playwright process belongs to: everything left of its `node_modules`. That is
 * the one path present in every spelling of the invocation (`npx`, an `.bin` shim, a direct
 * `node ...cli.js`), so it identifies the checkout without parsing arguments.
 *
 * IT IS NOT ALWAYS THE WORKTREE THE RUN BELONGS TO. A linked worktree usually has no
 * node_modules of its own, so its runs resolve the MAIN checkout's Playwright and are
 * attributed there. That is the honest answer to "whose node_modules is this" and the wrong
 * answer to "whose run is this" - a caller that needs the second one identifies itself by
 * process ancestry instead (`selfAndAncestors`).
 */
export function rootOfCommand(command) {
  // Split into ARGUMENTS first, then look inside one, rather than running a regex across the
  // whole command line. A single regex cannot get this right: a checkout path may contain
  // spaces (so whitespace cannot bound the match), but if the pattern is allowed to cross
  // whitespace it will happily span two unrelated arguments and glue them into a path that
  // never existed - observed producing `.../sleeper.mjs 60000 C:/claude/NoaCG-Studio` from a
  // command line whose real root was the second of those. Quoting is what actually resolves
  // the ambiguity, and quoting is a property of the argument, not of the character stream.
  for (const arg of splitArgs(command)) {
    const at = arg.toLowerCase().indexOf('node_modules');
    if (at <= 0) continue; // absent, or the argument IS node_modules with no root before it
    const root = arg.slice(0, at).replace(/[\\/]+$/, '');
    if (root) return normalize(root);
  }
  return null;
}

/**
 * A command line's arguments. Quoted runs stay whole (so a path with spaces survives); anything
 * else splits on whitespace. This is not a full shell parser and does not need to be - it only
 * has to keep one filesystem path from bleeding into the next.
 */
function splitArgs(command) {
  return command.match(/"[^"]*"|'[^']*'|\S+/g)?.map((arg) => arg.replace(/^["']|["']$/g, '')) ?? [];
}

/** What is running, so a refusal names the job rather than only reporting that one exists. */
function labelOf(command) {
  const sweep = SWEEP.exec(command);
  if (sweep) return `${sweep[1]} sweep`;
  if (/playwright\.catalog\.config/.test(command)) return 'catalog calibration gate';
  if (/playwright\.live\.config/.test(command)) return 'configured/live suite';
  const specs = command.match(/[\w-]+\.spec\.ts/g);
  if (specs) return `${specs.length} spec file${specs.length === 1 ? '' : 's'}`;
  return 'full offline suite';
}

/**
 * The checkout a SWEEP belongs to. A sweep is invoked as `node scripts/l3-sweep.mjs`, usually
 * with a relative path and no `node_modules` anywhere in the command line, so `rootOfCommand`
 * cannot see it. Its working directory is the checkout instead - which the command line does
 * not carry, so an absolute script path is the only case we can attribute confidently.
 * Everything else is reported against the repo it must belong to, since only a checkout of this
 * repo has these scripts at all.
 */
function rootOfSweep(command, fallbackRoot) {
  for (const arg of splitArgs(command)) {
    if (!SWEEP.test(arg)) continue;
    const at = arg.toLowerCase().lastIndexOf('/scripts/');
    const winAt = arg.toLowerCase().lastIndexOf('\\scripts\\');
    const cut = Math.max(at, winAt);
    if (cut > 0) return normalize(arg.slice(0, cut));
  }
  return fallbackRoot;
}

/**
 * A pid and every process above it, as a Set - "which running processes am I part of".
 *
 * THE ROOT IS NOT ALWAYS ENOUGH TO RECOGNISE YOUR OWN RUN. `rootOfCommand` reads the checkout
 * out of the path in front of `node_modules`, and a LINKED WORKTREE normally has no
 * node_modules of its own: `npx playwright` there resolves the MAIN checkout's copy, so the
 * run's command line names the main checkout while its cwd is the worktree. `exclude` then
 * never matches, the guard sees the run as somebody else's, and every worktree suite queues
 * behind ITSELF for the full 30-minute cap before starting anyway. Ancestry is the identity
 * that survives that, because it is a fact about processes rather than about paths.
 *
 * A process list that cannot be read (the fail-open case) yields just the pid itself.
 */
export function selfAndAncestors(pid = process.pid, processes = nodeProcesses()) {
  const parentOf = new Map(processes.map((p) => [p.pid, p.ppid]));
  const chain = new Set([pid]);
  for (let at = parentOf.get(pid); at && !chain.has(at); at = parentOf.get(at)) chain.add(at);
  return chain;
}

/**
 * Browser-driving work active anywhere on this machine, longest-running first: Playwright runs
 * AND the catalog sweeps and benches, which cost the same memory under a different name.
 *
 * `exclude` drops work belonging to that checkout - pass your own root to ask "is anyone ELSE
 * running?", omit it to ask "is anything running at all?". `excludePids` drops work by PROCESS
 * IDENTITY instead, which is what a caller running INSIDE the run must use (see
 * `selfAndAncestors`).
 *
 * A sweep whose checkout cannot be read from its command line (the usual case - it is launched
 * as `node scripts/l3-sweep.mjs` from inside the checkout, and a working directory does not
 * appear in a command line) is attributed to `unattributableRoot`. That defaults to a sentinel
 * rather than to the caller's own root, because guessing "it's mine" would make `exclude` hide
 * it, and a sweep you cannot see is exactly the one that overloads the machine.
 */
export function activeRuns({ exclude, excludePids, unattributableRoot = '<unknown checkout>' } = {}) {
  return nodeProcesses()
    .filter((p) => RUNNER.test(p.command) || SWEEP.test(p.command))
    .map((p) => ({
      pid: p.pid,
      root: RUNNER.test(p.command) ? rootOfCommand(p.command) : rootOfSweep(p.command, unattributableRoot),
      label: labelOf(p.command),
      // A SWEEP never queues behind anything; only a Playwright run has a globalSetup that
      // waits. `blockingRuns` needs to tell the two apart, and `startedAt` is how two runs
      // that can both be waiting decide which of them goes first.
      kind: RUNNER.test(p.command) ? 'run' : 'sweep',
      startedAt: p.startedAt ?? null,
      elapsedMin: p.startedAt ? Math.round(((Date.now() - p.startedAt) / 60_000) * 10) / 10 : null,
    }))
    .filter((r) => !excludePids?.has(r.pid))
    .filter((r) => r.root && !(exclude && sameRoot(r.root, exclude)))
    .sort((a, b) => (b.elapsedMin ?? 0) - (a.elapsedMin ?? 0));
}

/**
 * Two Playwright runs started within this many milliseconds count as having started TOGETHER,
 * and the tie is settled by pid instead of by clock.
 *
 * The slack is not cosmetic. On POSIX `startedAt` is derived from `ps -o etimes`, which reports
 * ELAPSED WHOLE SECONDS - so the same process yields a value that wobbles by up to a second
 * depending on when the table was read, and two runs comparing each other a few seconds apart
 * must still reach the SAME verdict or they both stall again. Pid is stable, unique, and
 * available on every platform, which is all a tiebreak has to be.
 */
const SIMULTANEOUS_MS = 2_000;

/**
 * How long `--wait` will block before giving up.
 *
 * Matched to `QUEUE_TIMEOUT_MS` in e2e/_offline-guard.ts, which caps the OTHER waiter for this
 * same resource. That one has had a cap since 2026-08-21; this one did not, and the difference
 * is the single most expensive thing about the old queueing (docs/JOB_RUNNER_PLAN.md).
 */
const WAIT_CAP_SECONDS = 30 * 60;

/**
 * Which of `runs` a WAITING run must actually yield to.
 *
 * THE STALL THIS EXISTS TO PREVENT. A Playwright CLI that is sitting in its globalSetup waiting
 * looks exactly like one that is driving a browser - same process, same command line - because
 * this module reads the OS process table rather than any state a run publishes about itself. So
 * two runs started in the same second each saw the other as active work and queued behind it,
 * and neither could ever be the one that finished: both sat there until the 30-minute cap in
 * e2e/_offline-guard.ts let them through. Measured on 2026-08-21 - two worktrees, both idle at
 * ~2 s of CPU sixteen minutes in, and killing either one released the other within seconds.
 *
 * THE RULE. Runs are ordered by when they started, ties broken by pid, and a run yields only to
 * those AHEAD of it. That is a total order every run computes identically from the same process
 * table, so exactly one of any simultaneous set proceeds and the rest queue behind it in a
 * stable FIFO - no lock file, nothing to release, nothing to go stale, which is the property
 * this module is built on (see the header).
 *
 * A SWEEP is always yielded to, whenever it started: a sweep has no globalSetup and never waits
 * for anybody, so it can only ever be real work in progress.
 */
export function blockingRuns(runs, self) {
  return runs.filter((r) => {
    if (r.kind !== 'run') return true; // a sweep or bench: always real work
    if (r.pid === self.pid) return false;
    const known = typeof r.startedAt === 'number' && typeof self.startedAt === 'number';
    // An unreadable start time on either side falls back to the pid order alone. Both runs see
    // the same pair of values, so they still agree on who goes first - which is the only
    // property that matters here.
    if (!known || Math.abs(r.startedAt - self.startedAt) <= SIMULTANEOUS_MS) return r.pid < self.pid;
    return r.startedAt < self.startedAt;
  });
}

/**
 * This run's own identity for `blockingRuns`: the pid and start time of the Playwright CLI in
 * our own process chain.
 *
 * globalSetup does not necessarily run IN the CLI process, so `process.pid` is not reliably the
 * one other checkouts can see. The CLI is whichever of our ancestors the runner pattern matches;
 * failing that we fall back to this process, which still gives a stable, unique pid - the part
 * the tiebreak actually depends on.
 */
export function selfRun(pids = selfAndAncestors(), processes = nodeProcesses()) {
  const cli = processes.find((p) => pids.has(p.pid) && RUNNER.test(p.command));
  if (cli) return { pid: cli.pid, startedAt: cli.startedAt ?? null };
  const own = processes.find((p) => p.pid === process.pid);
  return { pid: process.pid, startedAt: own?.startedAt ?? null };
}

/** One human-readable line per active run. */
export function describeRuns(runs) {
  return runs
    .map((r) => `  - ${r.root} (pid ${r.pid}, ${r.label}${r.elapsedMin === null ? '' : `, ${r.elapsedMin} min in`})`)
    .join('\n');
}

/** Diagnostic policy only. None of these values decide ownership, scheduling or cleanup. */
export const HOLDER_SAMPLE_MS = 5_000;
export const HOLDER_MIN_AGE_MS = 10 * 60_000;
const BROWSER = /^(?:chrome(?:-headless-shell)?|chromium|msedge|firefox|webkit.*|MiniBrowser|playwright)(?:\.exe)?$/i;

/** A successful full OS table is required to claim absence of browser descendants. */
export function holderSample() {
  const processes = allProcesses();
  return { at: Date.now(), complete: process.platform === 'win32' && processes.length > 0, processes };
}

/**
 * Advisory classification over two full snapshots. CPU is a delta for the SAME identities,
 * including every descendant, never cumulative lifetime CPU and never evidence of death.
 * A changed tree or inaccessible row is unknown, rather than assumed idle.
 */
export function diagnoseHolders(runs, before, after, {
  minAgeMs = HOLDER_MIN_AGE_MS, minWindowMs = HOLDER_SAMPLE_MS, maxWindowMs = 120_000,
  maxCpuSeconds = 0.05,
} = {}) {
  const windowMs = after?.at - before?.at;
  const identity = (p) => p && Number.isFinite(p.createdMs) && Number.isFinite(p.cpuSeconds)
    && p.cpuSeconds >= 0 && typeof p.name === 'string' && p.name.length > 0;
  const family = (sample, run) => {
    const root = sample.processes.find((p) => p.pid === run.pid);
    if (!identity(root) || root.createdMs !== run.startedAt || root.createdMs > sample.at) return null;
    if (new Set(sample.processes.map((p) => p.pid)).size !== sample.processes.length) return null;
    const rows = [root, ...descendantsOf([run.pid], sample.processes)];
    if (rows.some((p) => !identity(p))) return null;
    // descendantsOf intentionally skips impossible parent links. In a diagnostic those links
    // mean incomplete evidence, not proof that the omitted child does not exist.
    const ids = new Set(rows.map((p) => p.pid));
    if (ids.has(root.ppid) || rows.some((p) => p.pid === p.ppid)) return null;
    if (sample.processes.some((p) => ids.has(p.ppid) && !ids.has(p.pid))) return null;
    return rows;
  };
  return runs.map((run) => {
    const result = { pid: run.pid, root: run.root, ageMs: after?.at - run.startedAt,
      windowMs, cpuDeltaSeconds: null, descendantCount: null, browserPids: null,
      status: 'unknown', reason: 'missing or incomplete process samples' };
    if (!before?.complete || !after?.complete
      || !Array.isArray(before.processes) || !Array.isArray(after.processes)) return result;
    const first = family(before, run), last = family(after, run);
    if (!first || !last) return { ...result, reason: 'missing or recycled process identity, CPU or descendant evidence' };
    const previous = new Map(first.map((p) => [p.pid, p]));
    if (first.length !== last.length || last.some((p) => previous.get(p.pid)?.createdMs !== p.createdMs)) {
      return { ...result, reason: 'descendant identities changed between samples' };
    }
    const deltas = last.map((p) => p.cpuSeconds - previous.get(p.pid).cpuSeconds);
    if (deltas.some((delta) => !Number.isFinite(delta) || delta < 0)) return { ...result, reason: 'invalid CPU delta' };
    result.cpuDeltaSeconds = deltas.reduce((sum, delta) => sum + delta, 0);
    result.descendantCount = last.length - 1;
    result.browserPids = last.slice(1).filter((p) => BROWSER.test(p.name)).map((p) => p.pid);
    if (!Number.isFinite(windowMs) || windowMs < minWindowMs || windowMs > maxWindowMs) {
      return { ...result, reason: 'sample window outside diagnostic bounds' };
    }
    if (result.ageMs < 0) return { ...result, reason: 'invalid process age' };
    if (result.ageMs < minAgeMs) return { ...result, status: 'young', reason: 'holder is still young' };
    if (result.browserPids.length) return { ...result, status: 'browser-active', reason: 'browser descendants are present' };
    if (result.cpuDeltaSeconds > maxCpuSeconds) return { ...result, status: 'cpu-active', reason: 'holder or descendants used CPU during the window' };
    // Only another, identity-confirmed holder can explain a blockingRuns wait. A sweep never
    // waits in globalSetup, and blockingRuns' sweep case must not excuse a self-wait.
    const others = runs.filter((other) => other.pid !== run.pid && family(before, other) && family(after, other));
    const blockers = run.kind === 'run' ? blockingRuns(others, run) : [];
    if (blockers.length) return { ...result, status: 'waiting', reason: `yields to other holder pid ${blockers.map((p) => p.pid).join(', ')}` };
    return { ...result, status: 'suspected-idle', reason: 'sustained low CPU with no browser descendants; advisory only, not an orphan or permission to terminate' };
  });
}

/** Short status output shares the exact evidence exposed in JSON. */
export function describeHolderDiagnostics(diagnostics) {
  return diagnostics.map((d) => `  - pid ${d.pid}: ${d.status}; age ${Number.isFinite(d.ageMs) ? Math.round(d.ageMs / 1000) + 's' : 'unknown'}; `
    + `CPU delta ${d.cpuDeltaSeconds === null ? 'unknown' : d.cpuDeltaSeconds.toFixed(3) + 's'} over ${d.windowMs}ms; `
    + `descendants ${d.descendantCount ?? 'unknown'}, browsers ${d.browserPids?.length ?? 'unknown'}; ${d.reason}`).join('\n');
}

/** Explicit status reads pay one bounded window; no scheduler or cleanup caller uses this. */
export async function sampleHolderDiagnostics(runs = activeRuns({})) {
  if (!runs.length) return [];
  const before = holderSample();
  await new Promise((done) => setTimeout(done, HOLDER_SAMPLE_MS));
  return diagnoseHolders(runs, before, holderSample());
}

/** The Vite dev server, however it was launched (`npx vite`, the `.bin` shim, a direct node call). */
const DEV_SERVER = /node_modules[/\\]+(?:\.bin[/\\]+\.{2}[/\\]+)?vite[/\\]+bin[/\\]+vite\.js/;

/**
 * A process that can only ever be part of a dev server's LAUNCH CHAIN, never its owner: the
 * `npm run dev` supervisor and the `cmd /c vite` shim git-bash and npm put in between. Anything
 * else the chain reaches - a terminal, explorer.exe, a service - is a real owner.
 */
const LAUNCH_CHAIN = /^(node|npm|cmd|bash|sh)(\.exe)?$/i;

/**
 * Is this dev server's launch chain ORPHANED - has it no living owner outside itself?
 *
 * Playwright starts the dev server as a child of its own CLI (playwright.config.ts `webServer`),
 * through `npm run dev` and a `cmd /c` shim. Killing the CLI - which is what a session does to a
 * stuck run - leaves that whole chain alive and listening, so `taskkill /PID <cli>` frees nothing.
 * Walking UP from the server tells the two cases apart, measured on this machine with one of each
 * running side by side: the leftover's chain broke three hops up AT ITS OWN `npm run dev`, whose
 * parent (the killed CLI) was gone, while a live session's server ran six hops up to
 * `explorer.exe`. So the test is not a hop count - it is whether the walk ever reaches a process
 * that is not itself part of the launch chain.
 */
function chainIsOrphaned(server, byPid) {
  const seen = new Set([server.pid]);
  for (let at = byPid.get(server.ppid); ; ) {
    if (!at) return { orphaned: true, chain: [...seen] }; // ended in a dead parent: nothing owns it
    if (!LAUNCH_CHAIN.test(at.name)) return { orphaned: false, chain: [] }; // terminal/desktop/service
    if (seen.has(at.pid)) return { orphaned: true, chain: [...seen] }; // recycled pid made a loop
    seen.add(at.pid);
    at = byPid.get(at.ppid);
  }
}

/**
 * Dev servers belonging to THIS repository - the main checkout or any worktree under it - whose
 * launch chain has no living owner. Pure over an injected process table so it can be tested
 * against real tables captured from both cases.
 */
export function orphanedDevServers(processes, root = repoRoot, { platform = process.platform } = {}) {
  const byPid = indexByPid(processes);
  const windows = platform === 'win32';
  // Windows paths are case-insensitive; POSIX ones are not.
  const fold = windows ? (path) => path.toLowerCase() : (path) => path;
  const repo = fold(normalize(root));
  const isServer = windows
    ? (p) => DEV_SERVER.test(p.command)
    : (p) => (DEV_SERVER.test(p.command) || POSIX_DEV_SERVER.test(p.command)) && onReservedE2ePort(p.command);
  const walk = windows ? chainIsOrphaned : posixChainIsOrphaned;
  return processes
    .filter(isServer)
    .map((p) => ({ ...p, root: rootOfCommand(p.command) }))
    // Only ever this repo's own checkouts. An unrelated Vite project on the same machine is
    // nobody's business here, and a worktree lives UNDER the repo root.
    .filter((p) => {
      const at = p.root && fold(p.root);
      // `ps` does not quote arguments, so a POSIX path with a space splits into a relative
      // fragment that resolve() would anchor in the cwd. The root must appear as written.
      if (!windows && !p.command.includes(`${p.root}/node_modules`)) return false;
      return !!at && (at === repo || at.startsWith(`${repo}/`));
    })
    // `chain` is the server and the launch-chain processes above it, children first. Killing the
    // server alone frees the port but leaves its `npm run dev` and `cmd /c` shims resident, and
    // those are exactly as unowned as the server was.
    .map((p) => ({ pid: p.pid, root: p.root, ...walk(p, byPid) }))
    .filter((p) => p.orphaned)
    .map((p) => ({ pid: p.pid, root: p.root, chain: p.chain }));
}

// ── POSIX: the same question, asked of a different process model ─────────────────────────────
//
// On Linux and macOS an orphan is not left with a dead parent: it is REPARENTED to init (pid 1)
// or to a subreaper such as `systemd --user`, so the Windows walk above never sees the break
// (#3052). Reproduced on Linux: a Playwright-style detached `sh -c 'npm run dev -- --port N
// --strictPort'` whose launcher died showed `vite <- sh -c vite <- npm run dev <- sh -c npm ... <- 1`.
// So here a chain is orphaned when it climbs to init or a known reaper, and owned when it reaches
// anything else (a terminal, tmux, an agent, the job runner, a Playwright CLI).
//
// Only an E2E server is ever considered: `--strictPort` on a port this repo reserves for e2e.
// A plain `npm run dev` passes no `--port` (vite.config.ts claims it), so it is never a
// candidate. `npm run dev:worktree` does pass both, but its own node process is its owner while
// it lives. A server moved off the reserved range with DEV_PORT=n is never reported (safe side).

/** The vite CLI as POSIX shows it: npm runs the `.bin/vite` symlink, so argv[1] names the link. */
const POSIX_DEV_SERVER = /node_modules\/+\.bin\/+vite(?=\s|$)/;

/** Processes that only ever START a dev server: shells and npm, however npm's own argv reads. */
const POSIX_SHELL_OR_NPM = /^(sh|bash|dash|zsh|npm|npx)$/;
const NPM_ENTRY = /^(npm|npx|npm-cli\.js|npx-cli\.js)$/;

/** A subreaper below pid 1 that adopts orphans: `systemd --user`. */
const SUBREAPER = /^systemd$/;

/** A pid 1 that exists to run ONE container command, so a chain hanging from it is that command. */
const ENTRYPOINT_INIT = /^(tini|dumb-init|docker-init|catatonit)$/;

function baseName(arg = '') {
  return basename(arg).replace(/^-/, ''); // `-bash` is a login shell
}

function isPosixLaunchChain(p) {
  if (POSIX_SHELL_OR_NPM.test(p.name)) return true;
  if (!/^node\d*$/.test(p.name)) return false; // a plain node is an owner: an agent, a runner
  return NPM_ENTRY.test(baseName(splitArgs(p.command)[1]));
}

/** True when the command asks for `--strictPort` on one of the ports reserved for e2e. */
export function onReservedE2ePort(command) {
  const args = splitArgs(command);
  if (!args.includes('--strictPort')) return false;
  const at = args.indexOf('--port');
  const port = Number(at >= 0 ? args[at + 1] : args.find((a) => a.startsWith('--port='))?.slice(7));
  return Number.isInteger(port) && (port === 5174 || port === 5175 || slotPortOf(port) !== null);
}

const OWNED = Object.freeze({ orphaned: false, chain: [] });

function posixChainIsOrphaned(server, byPid) {
  const seen = new Set([server.pid]);
  const orphan = () => ({ orphaned: true, chain: [...seen] });
  for (let at = byPid.get(server.ppid); ; ) {
    // A parent cannot die on POSIX without its child being handed on, so a parent missing from
    // the table is one `ps` cannot see (another pid namespace, hidepid): owned, not orphaned.
    if (!at) return OWNED;
    // pid 1 is never signalled. When it is a shell, npm or an entrypoint init, the server IS the
    // container's own job; any other pid 1 (init, systemd, launchd, a VM agent) is reaping.
    if (at.pid === 1) {
      const owns = isPosixLaunchChain(at) || ENTRYPOINT_INIT.test(at.name);
      return owns ? OWNED : orphan();
    }
    if (!isPosixLaunchChain(at)) {
      return SUBREAPER.test(at.name) ? orphan() : OWNED;
    }
    if (seen.has(at.pid)) return orphan(); // recycled pid made a loop
    seen.add(at.pid);
    at = byPid.get(at.ppid);
  }
}

/** `ps -A -o pid=,ppid=,args=` output as `{ pid, ppid, name, command }`, name = argv[0]'s basename. */
export function parsePosixProcesses(stdout = '') {
  return stdout.split('\n')
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(line))
    .filter(Boolean)
    .map(([, pid, ppid, command]) => ({
      pid: Number(pid),
      ppid: Number(ppid),
      name: baseName(command.trim().split(/\s+/)[0]),
      command: command.trim(),
    }));
}

/**
 * Every process on a POSIX machine, for the dev-server check only. Fails open to an empty table.
 * `-ww`: without it `ps` cuts each line at $COLUMNS, dropping the `--port` the check needs.
 */
export function posixProcesses() {
  const res = spawnSync('ps', ['-ww', '-A', '-o', 'pid=,ppid=,args='], { encoding: 'utf8', timeout: 10_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
  return res.status === 0 && res.stdout ? parsePosixProcesses(res.stdout) : [];
}

// ── Codex delegation trees ───────────────────────────────────────────────────────────────────
//
// A Codex delegation leaves a process FAMILY behind, and until 2026-09-09 nothing ever collected
// it. Measured that evening on this laptop: 47 node.exe holding 2.3 GB, of which 30 belonged to
// three delegations that had finished 6, 8 and 13 hours earlier. One family is a broker, a
// `codex.js app-server`, a `codex.exe`, and the MCP servers that codex.exe starts - about 450 MB,
// resident forever, on a 16 GB machine whose job queue refuses to start work below a free-RAM
// floor of 3.0 to 4.0 GB, depending on whether anybody is at the machine.
//
// WHY THE PARENT CHAIN CANNOT BE THE ANSWER, and this is the whole reason the record exists. Half
// of every family is ALREADY severed: the broker spawns its app-server through a shell, that
// shell exits, and the app-server is left with a dead parent within seconds of starting. Measured
// on the two leaked trees - the broker's own parent was gone, and so were the parents of the
// `codex.js app-server`, of the security MCP server and of both halves of the `npx @playwright/mcp`
// pair. So "walk down from the thing I started" finds a fraction of the family, and "kill what
// looks orphaned" would take the owner's DESKTOP Codex app with it: its MCP servers are severed
// in exactly the same way and look identical.
//
// SO OWNERSHIP IS RECORDED, NEVER INFERRED. `codex-rescue.mjs` writes down what it launched -
// each pid WITH the time it started - and this detector kills only what that record names and
// what the machine still agrees is that same process. Everything else is KEPT and named.

/**
 * The owner's own Codex DESKTOP APP - `ChatGPT.exe` from the WindowsApps package, and the
 * `codex.exe` it runs out of its private `AppData\Local\OpenAI\Codex\bin` directory.
 *
 * THE ONE THING THAT MUST NEVER HAPPEN HERE. He works in that application; closing it destroys
 * whatever is open in it. It is matched by executable PATH rather than by process name, because
 * the plugin's Codex and the desktop app's Codex are both called `codex.exe` and differ only in
 * where they live (the plugin's is the npm install under `AppData\Roaming\npm`). The one name
 * match, `ChatGPT.exe`, is the desktop app's own binary and is not a name any other program on
 * this machine has.
 *
 * `runtimes[/\\]cua_node` is deliberately NOT here even though it sits under the same
 * `AppData\Local\OpenAI\Codex` root: that runtime is shared, and the plugin's own delegations
 * were measured running MCP servers out of it. Widening this pattern to the whole directory
 * would make it match half the plugin family and quietly turn the guard into a blanket refusal.
 */
const DESKTOP_CODEX_PATH = /[/\\](?:windowsapps[/\\]openai\.codex|appdata[/\\]local[/\\]openai[/\\]codex[/\\]bin[/\\])/i;
const DESKTOP_CODEX_NAME = /^chatgpt\.exe$/i;

/**
 * Is `parent` believably the parent of `child`?
 *
 * A real parent is OLDER than its child. Windows hands a dead process's number to the next one
 * that starts, so a "parent" that started after its child is a stranger wearing the dead parent's
 * pid - and following that link would walk from our tree into somebody else's. Unknown start
 * times fall back to trusting the link, which is the direction that keeps a real family together;
 * every kill is separately gated on a start time that matches the record.
 */
export function believableParent(parent, child) {
  if (!parent || !child) return false;
  if (!Number.isFinite(parent.createdMs) || !Number.isFinite(child.createdMs)) return true;
  return parent.createdMs <= child.createdMs;
}

/** A pid's ancestors, outward from its parent, stopping at a link that cannot be real. */
export function ancestorsOf(pid, processes) {
  const byPid = indexByPid(processes);
  const chain = [];
  const seen = new Set([pid]);
  for (let at = byPid.get(pid); at; ) {
    const parent = byPid.get(at.ppid);
    if (!parent || seen.has(parent.pid) || !believableParent(parent, at)) break;
    seen.add(parent.pid);
    chain.push(parent);
    at = parent;
  }
  return chain;
}

/**
 * Does this process belong to the owner's desktop Codex app - itself, or anywhere below it?
 *
 * Asserted before every kill, including kills of pids our own record names. The record makes that
 * combination impossible in theory (we never launched the desktop app), which is exactly why it
 * is worth asserting: the case it catches is a record gone wrong, and the cost of missing it is
 * the application he is working in.
 */
export function underDesktopCodex(pid, processes) {
  const self = processes.find((p) => p.pid === pid);
  if (!self) return false;
  return [self, ...ancestorsOf(pid, processes)].some(
    (p) => DESKTOP_CODEX_NAME.test(p.name ?? '') || DESKTOP_CODEX_PATH.test(p.command ?? ''),
  );
}

/** Everything running below `pids`, through links that can be real. Roots are not included. */
export function descendantsOf(pids, processes) {
  const children = new Map();
  for (const p of processes) {
    if (!children.has(p.ppid)) children.set(p.ppid, []);
    children.get(p.ppid).push(p);
  }
  const found = new Map();
  const queue = [...pids].map((pid) => processes.find((p) => p.pid === pid)).filter(Boolean);
  const seen = new Set(queue.map((p) => p.pid));
  while (queue.length > 0) {
    const at = queue.shift();
    for (const child of children.get(at.pid) ?? []) {
      if (seen.has(child.pid) || !believableParent(at, child)) continue;
      seen.add(child.pid);
      found.set(child.pid, child);
      queue.push(child);
    }
  }
  return [...found.values()];
}

/** A job's start is recorded just after its shell is created; this covers the gap and clock grain. */
const ROOT_START_SLACK_MS = 5_000;

/**
 * The browser work running below the process `pid`, started at `startedAt`: a browser, or a
 * Playwright test CLI doing more than listing. What the job queue asks of a job it priced as
 * light work.
 *
 * A COMMAND'S TEXT CANNOT SAY WHAT IT WILL LAUNCH. `node scripts/before-after.mjs` that spawns
 * `npx playwright test` reads as an ordinary node script, and on 2026-10-09 one was admitted as
 * light work at 1.7 GB free, under the 4 GB a browser job is held to. Its process tree tells the
 * truth whatever the wrapper is called. Matching what is RUNNING also keeps ordinary node scripts
 * out: one that opens no browser has nothing here to find, and a command line that merely names
 * a sweep script (a lint run over it) is not one.
 *
 * THE PID MUST STILL BE THE JOB'S. Windows reuses pids, and the caller kills what this finds, so a
 * root that started after the job did is somebody else - the owner's own Chrome, say - and has
 * nothing below it as far as this answer goes. An unknown start time is treated the same way.
 */
export function browserWorkBelow(pid, startedAt, processes) {
  const root = processes.find((p) => p.pid === pid);
  if (!Number.isFinite(root?.createdMs) || !(root.createdMs <= startedAt + ROOT_START_SLACK_MS)) return [];
  return descendantsOf([pid], processes).filter((p) =>
    BROWSER.test(p.name ?? '') || (RUNNER.test(p.command ?? '') && !isPlanOnly(p.command)));
}

/**
 * Codex delegation trees that may be closed, and - just as importantly - the processes that may
 * not be, each with the reason it stays.
 *
 * A tree is orphaned when BOTH halves hold:
 *
 *   1. THE WORK IS OVER. Every delegation the record names has reached an outcome. One broker
 *      serves every delegation in a workspace (measured: two jobs 100 s apart shared one
 *      `codex.exe`), so one unfinished job keeps the whole family.
 *   2. THE PROCESS IS STILL THE ONE WE RECORDED. Its pid AND its start time match. A pid alone is
 *      not an identity on Windows, and hours pass between the recording and the sweep.
 *
 * "The launching session is gone" is deliberately NOT a trigger. This wrapper orphans its launch
 * on purpose (defect 1 in codex-rescue.mjs) so a delegation SURVIVES the session that asked for
 * it; treating a closed session as evidence of abandonment would kill running work. The one place
 * the launcher's liveness does decide anything is a record with no delegation at all - a launch
 * that never got a job id back - which is the launch-timeout leak and nothing else.
 *
 * Pure over an injected process table and injected records, so the fixtures below can be real
 * tables captured from this machine - including the desktop app's, which must never be a
 * candidate and cannot be tested any other way.
 */
export function orphanedCodexTrees(processes, records = []) {
  const byPid = indexByPid(processes);
  return records.map((record) => {
    const kept = [];
    const keep = (pid, why) => kept.push({ pid, why });

    const unfinished = (record.jobs ?? []).filter((job) => !job.finished);
    const launcherAlive = record.launcher ? isRecorded(byPid.get(record.launcher.pid), record.launcher) : false;
    const waiting = unfinished.length > 0
      ? `${unfinished.length} delegation(s) in this workspace have not finished`
      : (record.jobs ?? []).length === 0 && launcherAlive
        ? 'the launch has not recorded a delegation yet'
        : null;

    // Recorded pids first, then whatever is running BELOW the ones that proved to be ours - a
    // child of a process we own is ours by construction, and that is how MCP servers started
    // after the last recording are collected.
    const proved = [];
    for (const owned of record.owned ?? []) {
      const live = byPid.get(owned.pid);
      if (!live) continue; // already gone: nothing to keep and nothing to kill
      if (!isRecorded(live, owned)) {
        keep(owned.pid, `pid was reused - it is now ${live.name || 'another process'}, started later than the one we launched`);
        continue;
      }
      if (underDesktopCodex(owned.pid, processes)) {
        keep(owned.pid, 'it belongs to the desktop Codex app, which is never a candidate');
        continue;
      }
      proved.push({ pid: owned.pid, what: owned.what ?? 'recorded', createdMs: live.createdMs });
    }
    for (const child of descendantsOf(proved.map((p) => p.pid), processes)) {
      if (proved.some((p) => p.pid === child.pid)) continue;
      if (underDesktopCodex(child.pid, processes)) {
        keep(child.pid, 'it belongs to the desktop Codex app, which is never a candidate');
        continue;
      }
      proved.push({ pid: child.pid, what: 'started by a process we recorded', createdMs: child.createdMs });
    }

    // `unfinished` is the count, not the sentence: a caller that is about to DELETE this
    // workspace's directory has to know that work is still running there, and reading a
    // human-readable line to find out is one rewording away from silently saying no.
    const head = { ...treeHead(record), unfinished: unfinished.length };
    if (waiting) {
      for (const p of proved) keep(p.pid, waiting);
      return { ...head, kill: [], kept, waiting };
    }
    // Youngest first, so a parent is never signalled before the children it started.
    const kill = proved.sort((a, b) => (b.createdMs ?? 0) - (a.createdMs ?? 0));
    return { ...head, kill, kept, waiting: null };
  });
}

/** The record's identity as a report line's subject: which workspace, which broker, which jobs. */
function treeHead(record) {
  return {
    workspace: record.workspace ?? '<unknown workspace>',
    stateDir: record.stateDir ?? null,
    endpoint: record.endpoint ?? null,
    jobs: (record.jobs ?? []).map((job) => job.id),
  };
}

/** Is the live process the one the record names - same pid AND same start time? */
function isRecorded(live, owned) {
  if (!live || !owned) return false;
  if (!Number.isFinite(owned.createdMs) || !Number.isFinite(live.createdMs)) return false;
  return live.pid === owned.pid && live.createdMs === owned.createdMs;
}

/**
 * Playwright workers, browser shells, and DEV SERVERS with no live CLI to belong to - what a
 * killed or crashed run leaves behind. The workers and shells hold real RAM; the dev server
 * holds this checkout's e2e PORT, which is worse than wasteful - the guard hook refuses every
 * following run until somebody finds and kills it by hand.
 *
 * `delegations` is the Codex ownership ledger, when the caller has one - `codex-rescue.mjs`
 * reads it, because the job store is its business and not this module's. With none, the codex
 * half of the answer is empty, which is the fail-closed direction: no record, no candidate.
 */
export function orphanProcesses({ delegations = [], nodes = nodeProcesses(), shells = browserShells(), table: givenTable, serverTable } = {}) {
  const table = givenTable ?? allProcesses();
  // Sweeps own browser descendants too. CPU diagnostics never enter this decision.
  const runsExist = nodes.some((p) => RUNNER.test(p.command) || SWEEP.test(p.command));
  const workers = nodes.filter((p) => WORKER.test(p.command));
  // A live Playwright CLI says nothing about a Codex delegation, so it does not gate this half.
  // The Playwright leftovers are proved orphaned by the ABSENCE of a CLI; a delegation tree is
  // proved by its own record, which is a stronger fact and an unrelated one.
  const codexTrees = orphanedCodexTrees(table, delegations);
  if (runsExist) return { workers: [], shells: [], servers: [], codexTrees };
  // `allProcesses` is Windows-only, so POSIX reads its own table for this one check, and only
  // here, where the answer is used. A caller that hands in a table (the tests) never reaches `ps`.
  const ownTable = givenTable || process.platform === 'win32' ? table : posixProcesses();
  return { workers, shells, servers: orphanedDevServers(serverTable ?? ownTable), codexTrees };
}

function browserShells() {
  if (process.platform !== 'win32') return [];
  const script =
    "@(Get-Process -Name chrome-headless-shell -ErrorAction SilentlyContinue | " +
    'Select-Object Id,@{n="Mb";e={[int]($_.WorkingSet64/1MB)}}) | ConvertTo-Json -Compress';
  const res = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
  });
  if (res.status !== 0 || !res.stdout?.trim()) return [];
  try {
    const rows = JSON.parse(res.stdout);
    return (Array.isArray(rows) ? rows : [rows]).map((r) => ({ pid: r.Id, mb: r.Mb }));
  } catch {
    return [];
  }
}

// ── CLI ─────────────────────────────────────────────────────────────────────

if (process.argv[1] && normalize(process.argv[1]) === normalize(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);

  if (args.includes('--diagnose')) {
    const diagnostics = await sampleHolderDiagnostics();
    console.log(args.includes('--json') ? JSON.stringify({ diagnostics })
      : describeHolderDiagnostics(diagnostics) || 'No browser-driving holders.');
    process.exit(0); // information only, never a scheduling verdict
  }

  if (args.includes('--orphans')) {
    const { workers, shells, servers } = orphanProcesses();
    const mb = shells.reduce((sum, s) => sum + s.mb, 0);
    if (workers.length === 0 && shells.length === 0 && servers.length === 0) {
      console.log('No orphaned Playwright processes - nothing is holding RAM or a port between runs.');
      process.exit(0);
    }
    const serverLines = servers.map((s) => `\n  - dev server pid ${s.pid} for ${s.root}`).join('');
    console.log(
      `Orphaned from a killed or crashed run: ${workers.length} worker process(es), ` +
        `${shells.length} browser shell(s) holding ~${mb} MB, and ${servers.length} dev server(s).` +
        serverLines +
        '\nNo browser-driving run is present, so nothing will reap these. ' +
        'A dev server left here also holds its checkout\'s e2e PORT, which is what makes the next ' +
        'run refuse to start. Close them with:\n' +
        '  node scripts/e2e-runs.mjs --kill-orphans',
    );
    process.exit(1);
  }

  if (args.includes('--kill-orphans')) {
    const { workers, shells, servers } = orphanProcesses();
    if (workers.length === 0 && shells.length === 0 && servers.length === 0) {
      console.log('Nothing to clean up.');
      process.exit(0);
    }
    // Only ever reached when NO browser-driving run is present, so none of these can belong to a
    // live run - that check is the whole safety argument for killing anything here. A dev
    // server clears a second bar on top of it: its launch chain has no living owner either,
    // so it is not somebody's `npm run dev` or a preview the tools started.
    let killed = 0;
    // A server's CHAIN goes children-first, so the shims cannot outlive what they were shimming.
    const targets = [...workers, ...shells, ...servers.flatMap((s) => s.chain.map((pid) => ({ pid })))];
    for (const p of targets) {
      try {
        process.kill(p.pid);
        killed++;
      } catch {
        // Already gone, or not ours to signal. Either way there is nothing to report.
      }
    }
    const ports = servers.length ? `, freeing ${servers.length} checkout's e2e port` : '';
    console.log(`Closed ${killed} orphaned process(es)${ports}.`);
    process.exit(0);
  }

  const wait = args.includes('--wait');
  const asJson = args.includes('--json');
  const mine = args.includes('--all') ? undefined : repoRoot;

  let runs = activeRuns({ exclude: mine });

  if (wait) {
    let waited = 0;
    while (runs.length > 0) {
      if (waited === 0) {
        console.log(`Waiting for ${runs.length} browser-driving job(s) to finish:\n${describeRuns(runs)}`);
      } else if (waited % 60 === 0) {
        console.log(`  still waiting (${waited / 60} min)...`);
      }
      // THE CAP. This loop used to have none, while the OTHER waiter for the same resource -
      // `waitForOtherRuns` in e2e/_offline-guard.ts - has had a 30-minute one since 2026-08-21.
      // Unbounded, it outlives the shell that started it (an agent's tool call is killed at
      // 600 s), so the run never starts and nothing anywhere says so: the session sees a timed
      // out command and the queue sees a run that never existed. A wait that cannot end is
      // indistinguishable from a wait that has died, which is the whole problem.
      if (waited >= WAIT_CAP_SECONDS) {
        console.error(
          `Gave up waiting after ${WAIT_CAP_SECONDS / 60} min. Still active:\n${describeRuns(runs)}\n` +
            'Nothing was started. Enqueue the work instead of waiting for it, and it will run when a ' +
            'slot frees:\n  node scripts/jobs.mjs add "<the command>"\n' +
            '(docs/JOB_RUNNER_PLAN.md; `node scripts/jobs.mjs` shows the queue.)',
        );
        process.exit(1);
      }
      await new Promise((done) => setTimeout(done, 5_000));
      waited += 5;
      runs = activeRuns({ exclude: mine });
    }
    if (waited > 0) console.log(`Clear after ${Math.round(waited / 6) / 10} min.`);
    process.exit(0);
  }

  if (asJson) {
    process.stdout.write(`${JSON.stringify({ runs, count: runs.length })}\n`);
    process.exit(runs.length > 0 ? 1 : 0);
  }

  if (runs.length === 0) {
    console.log('No suite, sweep or bench is running in any other checkout of this repo.');
    process.exit(0);
  }
  console.log(`${runs.length} browser-driving job(s) active:\n${describeRuns(runs)}`);
  process.exit(1);
}
