// A Playwright reporter that refuses to let a run which could not finish honestly end green.
//
// WHY. A full local run once died on ENOSPC while its reporter was summarising: Playwright
// artifacts and the sibling worktrees had filled the disk, workers were killed as the summary
// printed, and the run ended with a passing tail and exit code 0. The exit code is the thing this
// repo says to read, and it lied. More free space only moves when that happens next; the defect is
// that a run that could not finish looks exactly like one that did.
//
// So the run's own status is overridden to `failed`, with the reason printed last, when any of
// these is true at the end of a run that would otherwise pass:
//   - an error anywhere in the run says ENOSPC (no space left on the device);
//   - a test the run planned never reported a result - the run was truncated, whatever the cause;
//   - the disk the run writes to has less than DISK_FLOOR_BYTES free, so its artifacts and its
//     verdict may both be partial;
//   - a spec file the run was told to expect (NOACG_E2E_EXPECTED_SPECS, the plan's file list for a
//     CI shard) planned no test at all. A selected spec can vanish without failing anything: a
//     `test.only` elsewhere in the run filters it out where `forbidOnly` is off, a filter that no
//     longer matches its path drops it, or its tests were deleted or wrapped away. Playwright then
//     runs the rest and passes (cicd-improvement ci05).
//
// Wired into every Playwright config beside the visible reporter, so it covers a run however it is
// started (`npm run test:e2e`, the affected runner, the job queue, CI) - except a run given its
// own `--reporter` on the command line, which replaces the config's list. It is the LAST reporter
// on purpose: the others print their summary first, and the reason a pass is refused comes after.
// The decision is the pure `runProblems`, tested in scripts/e2e-run-integrity.test.mjs with a
// stubbed disk.
import { statfsSync } from 'node:fs';
import path from 'node:path';

const BUSY_PORT = /^(?:Error: )?(\S+) is already used, make sure that nothing is running on the port/m;

/**
 * What to do when Playwright refuses a busy port, or null for any other error. No suite adopts a
 * server it did not start (issue #2511): one started by hand holds whoever started it's backend
 * and admin key in its api/ handlers, where no check can read them. Playwright's own message ends
 * "or set reuseExistingServer:true", which is that hole, so the run says what to do instead.
 */
export function busyPortHint(error) {
  const match = BUSY_PORT.exec(String(error?.message ?? error ?? ''));
  if (!match) return null;
  return (
    `\n${match[1]} is this checkout's e2e port and something is already serving it. Every suite starts ` +
    `its own server with the environment its config pins, and never adopts one it did not start ` +
    `(issues #2495, #2511): a server started by hand can hold a real backend and admin key. Stop that server ` +
    `(a \`npm run dev:worktree\` you started, or preview_stop), or run \`node scripts/e2e-runs.mjs ` +
    `--orphans\` to find one a killed run left behind, then re-run. Do not set reuseExistingServer.\n`
  );
}

/** Below this much free space at the end of a run, the run is about the disk, not the product. */
export const DISK_FLOOR_BYTES = 1024 ** 3;

const ENOSPC = /\bENOSPC\b|no space left on device/i;
// Linux reports an exhausted inotify watch limit as ENOSPC too, and the dev server's watcher logs
// it through the reporter. That is not a full disk.
const WATCH_LIMIT = /file watchers/i;

/** True when an error or output chunk reports the disk filling. */
export function mentionsEnospc(value) {
  if (value == null) return false;
  const text = typeof value === 'string' || Buffer.isBuffer(value)
    ? String(value)
    : [value.message, value.stack, value.value].filter(Boolean).join('\n');
  return ENOSPC.test(text) && !WATCH_LIMIT.test(text);
}

/** The spec files a run must plan tests from: names separated by whitespace or commas. */
export function expectedSpecs(value) {
  return String(value ?? '').split(/[\s,]+/).map((s) => s.replaceAll('\\', '/').replace(/^\.?\//, '')).filter(Boolean);
}

/**
 * The expected spec files no planned test comes from. A name is a path relative to the config's
 * directory (`e2e/foo.spec.ts`, as CI names a shard's files) or to a test directory (`foo.spec.ts`),
 * and it matches only that exact file: `foo.spec.ts` is `<testDir>/foo.spec.ts`, never
 * `<testDir>/sub/foo.spec.ts` or `<testDir>/other-foo.spec.ts` (issue #1868).
 * @param {string[]} expected
 * @param {string[]} files the planned tests' absolute file paths
 * @param {string[]} dirs the absolute directories a name may be relative to
 */
export function missingSpecs(expected, files, dirs) {
  const seen = new Set(files.map((f) => path.resolve(f)));
  return expected.filter((name) => !dirs.some((dir) => seen.has(path.resolve(dir, name))));
}

/**
 * The spec file a test was loaded from: its file suite's location, not the test's own, which is
 * wherever `test()` was called (a helper that declares tests for its importers).
 */
export function specFileOf(test) {
  let suite = test.parent;
  // `type` is a method on newer reporter APIs and a property on older ones.
  const typeOf = (x) => (typeof x.type === 'function' ? x.type() : x.type);
  while (suite && typeOf(suite) !== 'file') suite = suite.parent;
  return suite?.location?.file ?? test.location?.file ?? '';
}

/**
 * True when a Playwright command line replaces the config's reporters, and with them this one and
 * any guard beside it. playwright.catalog.config.ts and scripts/catalog-specs.mjs refuse such a run,
 * because the catalog bench's scope guard is a reporter (cicd-improvement ci12, rule S12).
 */
export const replacesReporters = (argv) => argv.some((a) => a === '--reporter' || a.startsWith('--reporter='));

/** Free bytes on the volume holding `dir`, or null when it cannot be read. */
function freeBytes(dir, statfs) {
  try {
    const stats = statfs(dir);
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return null;
  }
}

/**
 * Why this run is not a verdict, as sentences; empty when it is one.
 * @param {{ planned: number, unreported: number, enospc: boolean, free: number|null, missing?: string[] }} run
 */
export function runProblems({ planned, unreported, enospc, free, missing = [] }) {
  const problems = [];
  if (missing.length > 0) problems.push(`${missing.length} selected spec file(s) planned no test, so they never ran: ${missing.join(', ')}`);
  if (enospc) problems.push('the disk filled during the run (ENOSPC), so workers, artifacts or results may be missing');
  if (unreported > 0) problems.push(`${unreported} of ${planned} planned test(s) never reported a result, so the run was cut short`);
  if (free !== null && free < DISK_FLOOR_BYTES) {
    const mb = (bytes) => Math.round(bytes / 1024 ** 2);
    problems.push(`only ${mb(free)} MB is free on the disk the run writes to (floor ${mb(DISK_FLOOR_BYTES)} MB)`);
  }
  return problems;
}

export default class RunIntegrity {
  constructor(options = {}) {
    // `--list` and `merge-reports` load the same reporters but run nothing, so they are not runs.
    this.active = options._mode !== 'list' && options._mode !== 'merge';
    this.statfs = options.statfs ?? statfsSync;
    this.enospc = false;
    this.suite = null;
    this.dir = process.cwd();
    this.specDirs = [this.dir];
    this.expected = expectedSpecs(options.expected ?? process.env.NOACG_E2E_EXPECTED_SPECS);
  }

  printsToStdio() {
    return false;
  }

  onBegin(config, suite) {
    this.suite = suite;
    this.dir = config.rootDir ?? this.dir;
    const configDir = config.configFile ? path.dirname(config.configFile) : process.cwd();
    this.specDirs = [configDir, this.dir, ...(config.projects ?? []).map((p) => p.testDir).filter(Boolean)];
  }

  onTestEnd(test, result) {
    if ((result.errors ?? []).some(mentionsEnospc)) this.enospc = true;
  }

  onStdErr(chunk) {
    if (mentionsEnospc(chunk)) this.enospc = true;
  }

  onError(error) {
    if (mentionsEnospc(error)) this.enospc = true;
    const hint = busyPortHint(error);
    if (hint) console.error(hint);
  }

  onEnd(result) {
    if (!this.active || result.status !== 'passed') return undefined;
    const tests = this.suite ? this.suite.allTests() : [];
    const missing = missingSpecs(this.expected, tests.map(specFileOf), this.specDirs);
    const problems = runProblems({
      missing,
      planned: tests.length,
      unreported: tests.filter((test) => test.results.length === 0).length,
      enospc: this.enospc,
      free: freeBytes(this.dir, this.statfs),
    });
    if (!problems.length) return undefined;
    console.error('\nNOT A VERDICT - this run reports a pass it cannot stand behind:');
    for (const problem of problems) console.error(`  - ${problem}`);
    // Anything beyond the one selection problem is about the disk or a cut-short run.
    const diskOrTruncation = problems.length > (missing.length > 0 ? 1 : 0);
    console.error(diskOrTruncation
      ? 'Free disk space (old test-results/ folders, finished worktrees) and run it again; nothing here is a test result.\n'
      : 'A spec the plan selected was not in the run: look for a test.only, a renamed or emptied spec, or a filter that no longer matches it.\n');
    return { status: 'failed' };
  }
}
