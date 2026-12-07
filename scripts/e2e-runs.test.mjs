// Which CHECKOUT a running Playwright process belongs to. This is the load-bearing part of the
// cross-worktree guard: `activeRuns({ exclude: me })` uses it to decide whether a run is someone
// else's, so getting it wrong fails in both directions - attribute my own run elsewhere and the
// queue waits for me to finish before letting me start, attribute someone else's to me and the
// collision the guard exists to prevent goes through unnoticed.
//
// Every "real" case below is a command line copied verbatim from `Get-CimInstance Win32_Process`
// on this machine while suites were actually running.
//
// The cases are split by platform, because the root is normalised with `path.resolve` and that
// is platform-specific by design: on Linux a Windows path is not absolute, so resolve() prepends
// the cwd and `C:\claude\NoaCG-Studio` comes back as `<cwd>/C:/claude/NoaCG-Studio`. That is
// correct - and irrelevant, because rootOfCommand only ever sees command lines produced by the
// platform it is running on. Asserting a Windows shape on ubuntu tests nothing real and fails.
// The ARGUMENT-SPLITTING cases, which are the actual logic, are platform-neutral and always run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  allProcesses,
  diagnoseHolders,
  describeHolderDiagnostics,
  orphanProcesses,
  ancestorsOf,
  blockingRuns,
  descendantsOf,
  orphanedCodexTrees,
  orphanedDevServers,
  parsePosixProcesses,
  posixProcesses,
  rootOfCommand,
  sameRoot,
  selfAndAncestors,
  underDesktopCodex,
  withinRoot,
} from './e2e-runs.mjs';

const onlyWindows = { skip: process.platform !== 'win32' };
const onlyPosix = { skip: process.platform === 'win32' };

test('the full process table is the shared list, failing open with a short timeout', () => {
  const table = [{ pid: 1, ppid: 0, name: 'x.exe', command: 'x', createdMs: 5, cpuSeconds: 0.1, cwd: null }];
  const asked = [];
  assert.deepEqual(allProcesses({ list: (options) => (asked.push(options), { ok: true, processes: table }) }), table);
  assert.deepEqual(asked, [{ timeoutMs: 10_000, cwd: false }]);
  assert.deepEqual(allProcesses({ list: () => ({ ok: false, supported: true, processes: [], why: 'timed out' }) }), []);
});

test('the main checkout, launched through the .bin shim', onlyWindows, () => {
  const cmd = '"node"   "C:\\claude\\NoaCG-Studio\\node_modules\\.bin\\\\..\\@playwright\\test\\cli.js" test advanced-mode.spec.ts';
  assert.equal(rootOfCommand(cmd), 'C:/claude/NoaCG-Studio');
});

test('a linked worktree, launched with an absolute node path', onlyWindows, () => {
  const cmd =
    '"C:\\Program Files\\nodejs\\node.exe" C:\\claude\\NoaCG-Studio\\.claude\\worktrees\\creative-vocabulary-test-ff7b6d\\node_modules\\playwright\\lib\\worker\\workerProcessEntry.js';
  assert.equal(
    rootOfCommand(cmd),
    'C:/claude/NoaCG-Studio/.claude/worktrees/creative-vocabulary-test-ff7b6d',
  );
});

test('the node interpreter\'s own path is never mistaken for the checkout', onlyWindows, () => {
  // "C:\Program Files\nodejs\node.exe" comes FIRST and contains no node_modules, so the scan
  // has to walk past it rather than anchor on the first drive letter it sees.
  const cmd = '"C:\\Program Files\\nodejs\\node.exe" C:\\repo\\node_modules\\@playwright\\test\\cli.js test';
  assert.equal(rootOfCommand(cmd), 'C:/repo');
});

test('a checkout path containing spaces survives, because it is quoted', onlyWindows, () => {
  const cmd = '"node" "C:\\Users\\First Last\\My Repo\\node_modules\\@playwright\\test\\cli.js" test';
  assert.equal(rootOfCommand(cmd), 'C:/Users/First Last/My Repo');
});

test('a posix invocation resolves too', onlyPosix, () => {
  assert.equal(
    rootOfCommand('/usr/bin/node /home/dev/proj/node_modules/@playwright/test/cli.js test'),
    '/home/dev/proj',
  );
});

// ── Platform-neutral: the argument splitting itself, which is the actual logic ──────────────
// Asserted on the SHAPE of the answer rather than on an absolute path, so the same assertions
// hold wherever they run. This is the regression the rewrite exists for, so it must not be a
// case that silently skips on the platform CI happens to use.

test('a path is never glued across two separate arguments', () => {
  // The bug this replaced: a regex allowed to cross whitespace produced
  // ".../sleeper.mjs 60000 C:/claude/NoaCG-Studio" - two unrelated arguments as one path.
  const root = rootOfCommand(
    'node /tmp/sleeper.mjs 60000 /srv/checkout/node_modules/@playwright/test/cli.js test',
  );
  assert.ok(root, 'a root should be found');
  assert.ok(root.endsWith('/srv/checkout'), `expected the checkout argument, got ${root}`);
  assert.ok(!root.includes('sleeper'), `a preceding argument leaked into the path: ${root}`);
  assert.ok(!root.includes('60000'), `a preceding argument leaked into the path: ${root}`);
});

test('the argument before the checkout never contributes, even when it looks like a path', () => {
  const root = rootOfCommand('/usr/bin/node /opt/tools/runner.mjs /srv/checkout/node_modules/x/cli.js test');
  assert.ok(root.endsWith('/srv/checkout'), `got ${root}`);
  assert.ok(!root.includes('runner.mjs'), `got ${root}`);
});

test('a command with no node_modules has no root, rather than a wrong one', () => {
  // Returning null means the process is IGNORED. That is the safe direction for a non-run;
  // inventing a root would put a phantom checkout in the guard's refusal message.
  assert.equal(rootOfCommand('node scripts/dev-port.mjs'), null);
  assert.equal(rootOfCommand(''), null);
  // node_modules with nothing before it is not a checkout either.
  assert.equal(rootOfCommand('node node_modules/@playwright/test/cli.js test'), null);
});

// ── Identifying your OWN run when the root cannot ───────────────────────────────────────────
// A linked worktree has no node_modules, so `npx playwright` there runs the MAIN checkout's CLI
// and rootOfCommand attributes the run to the main checkout. `exclude: <worktree>` then never
// matches its own run, and the queue in e2e/_offline-guard.ts waits out its whole 30-minute cap
// behind the very process doing the waiting. Ancestry is what survives that.

test('a worktree run really does resolve to the MAIN checkout (the reason ancestry exists)', () => {
  const cmd = '"node" "/repo/node_modules/.bin/../@playwright/test/cli.js" test some.spec.ts';
  const root = rootOfCommand(cmd);
  assert.ok(root.endsWith('/repo'), `got ${root}`);
  assert.ok(!sameRoot(root, '/repo/.claude/worktrees/feature-x'), 'the worktree is not its own root here');
});

test('selfAndAncestors walks the parent chain', () => {
  const procs = [
    { pid: 40, ppid: 30, command: 'node cli.js test' },
    { pid: 30, ppid: 20, command: 'node npx-cli.js' },
    { pid: 20, ppid: 1, command: 'node shell' },
    { pid: 99, ppid: 1, command: 'node unrelated' },
  ];
  assert.deepEqual([...selfAndAncestors(40, procs)], [40, 30, 20, 1]);
  assert.ok(!selfAndAncestors(40, procs).has(99));
});

test('selfAndAncestors terminates on a cycle and on an unknown pid', () => {
  // A recycled pid can make the table describe a loop; the walk must not hang on it.
  const cyclic = [
    { pid: 7, ppid: 8, command: 'node a' },
    { pid: 8, ppid: 7, command: 'node b' },
  ];
  assert.deepEqual([...selfAndAncestors(7, cyclic)], [7, 8]);
  assert.deepEqual([...selfAndAncestors(1234, [])], [1234]);
});

test('roots compare case-insensitively and across slash spellings', onlyWindows, () => {
  // Windows is case-insensitive and the same checkout gets spelled both ways by different
  // launchers; if these did not compare equal, a run would never be recognised as its own.
  assert.ok(sameRoot('C:\\claude\\NoaCG-Studio', 'c:/claude/noacg-studio'));
  assert.ok(!sameRoot('C:/claude/NoaCG-Studio', 'C:/claude/NoaCG-Studio/.claude/worktrees/x'));
});

// ── WHO GOES FIRST when two runs start together ──
// A Playwright CLI sitting in its globalSetup WAITING looks exactly like one driving a browser,
// so before `blockingRuns` two simultaneous starts each queued behind the other and both sat out
// the 30-minute cap. The property every case below defends is the same one: whatever the pair,
// the two runs must reach OPPOSITE verdicts, computed independently from the same table.

/** Both sides of a pair, judged the way each one's own globalSetup would. */
function verdicts(runs) {
  return runs.map((self) => blockingRuns(runs, self).length === 0);
}

test('two runs started in the same second: exactly one proceeds', () => {
  const t = 1_700_000_000_000;
  const runs = [
    { pid: 200, kind: 'run', startedAt: t },
    { pid: 100, kind: 'run', startedAt: t },
  ];
  assert.deepEqual(verdicts(runs), [false, true], 'the lower pid goes first, the other waits');
});

test('an earlier run is yielded to whatever the pids say', () => {
  const t = 1_700_000_000_000;
  // The lower pid started LATER here, so a pid-only rule would let the newcomer barge in front
  // of work already under way.
  const runs = [
    { pid: 100, kind: 'run', startedAt: t + 60_000 },
    { pid: 200, kind: 'run', startedAt: t },
  ];
  assert.deepEqual(verdicts(runs), [false, true]);
});

test('starts within the POSIX rounding window count as simultaneous', () => {
  // `ps -o etimes` reports whole elapsed SECONDS, so the same process yields a startedAt that
  // wobbles by up to a second depending on when the table was read. Without the slack the two
  // sides could disagree about who started first and stall again.
  const t = 1_700_000_000_000;
  const runs = [
    { pid: 300, kind: 'run', startedAt: t + 1_400 },
    { pid: 150, kind: 'run', startedAt: t },
  ];
  assert.deepEqual(verdicts(runs), [false, true], 'settled by pid, not by the wobbling clock');
});

test('an unreadable start time still yields a decision, and the same one on both sides', () => {
  const runs = [
    { pid: 900, kind: 'run', startedAt: null },
    { pid: 800, kind: 'run', startedAt: 1_700_000_000_000 },
  ];
  assert.deepEqual(verdicts(runs), [false, true]);
});

test('a sweep is always yielded to, however late it started', () => {
  // A sweep has no globalSetup and never waits for anyone, so it can only ever be real work in
  // progress - ordering it against a run would starve the run for no reason.
  const t = 1_700_000_000_000;
  const sweep = { pid: 999, kind: 'sweep', startedAt: t + 600_000 };
  const self = { pid: 1, startedAt: t };
  assert.deepEqual(blockingRuns([sweep], self), [sweep]);
});

test('three simultaneous runs queue in a stable order rather than all proceeding', () => {
  const t = 1_700_000_000_000;
  const runs = [
    { pid: 30, kind: 'run', startedAt: t },
    { pid: 10, kind: 'run', startedAt: t },
    { pid: 20, kind: 'run', startedAt: t },
  ];
  assert.deepEqual(verdicts(runs), [false, true, false], 'exactly one proceeds');
  // And the queue behind it is FIFO by the same order, so nobody is starved.
  assert.equal(blockingRuns(runs, runs[0]).length, 2, 'pid 30 waits for both');
  assert.equal(blockingRuns(runs, runs[2]).length, 1, 'pid 20 waits only for pid 10');
});

test('a run never blocks on itself', () => {
  const self = { pid: 42, kind: 'run', startedAt: 1_700_000_000_000 };
  assert.deepEqual(blockingRuns([self], self), []);
});

// ── THE DEV SERVER A KILLED RUN LEAVES BEHIND ──
// Playwright starts the dev server as a child of its own CLI, through an npm script and a
// `cmd /c` shim, so killing the CLI frees the RAM and leaves the PORT held - and the guard hook
// then refuses every following run until somebody finds it by hand. The tables below are the
// shape captured from this machine with one leftover and one live server side by side: the
// leftover's chain broke at its own npm supervisor, the live one ran up to explorer.exe.

const REPO = 'C:/claude/NoaCG-Studio';
// These tables are Windows-shaped, so they ask the Windows question on every platform.
const WIN = { platform: 'win32' };
const viteCmd = (root) => `"node" "${root}\\node_modules\\.bin\\\\..\\vite\\bin\\vite.js"`;
const NPM_SUPERVISOR = '"node" "npm-cli.js" ' + 'run ' + 'dev';

/** server -> cmd shim -> the npm supervisor -> whatever owned the run. */
function serverTree({ pid, root, ownerPid, extra = [] }) {
  return [
    { pid, ppid: pid + 1, name: 'node.exe', command: viteCmd(root) },
    { pid: pid + 1, ppid: pid + 2, name: 'cmd.exe', command: 'cmd.exe /d /s /c vite' },
    { pid: pid + 2, ppid: ownerPid, name: 'node.exe', command: NPM_SUPERVISOR },
    ...extra,
  ];
}

test('a dev server whose launch chain lost its owner is an orphan', () => {
  // ownerPid 900 is the killed Playwright CLI: absent from the table.
  const procs = serverTree({ pid: 100, root: `${REPO}\\.claude\\worktrees\\feature-x`, ownerPid: 900 });
  const found = orphanedDevServers(procs, REPO, WIN);
  assert.equal(found.length, 1);
  assert.equal(found[0].pid, 100);
  // The shims are as unowned as the server, so they are reaped with it - children first.
  assert.deepEqual(found[0].chain, [100, 101, 102]);
});

test('a dev server still owned by a live session is left alone', () => {
  // The same tree, but the chain runs up into a real desktop session rather than ending nowhere.
  const procs = serverTree({
    pid: 200,
    root: `${REPO}\\.claude\\worktrees\\feature-y`,
    ownerPid: 800,
    extra: [{ pid: 800, ppid: 4, name: 'explorer.exe', command: 'C:\\Windows\\Explorer.EXE' }],
  });
  assert.deepEqual(orphanedDevServers(procs, REPO, WIN), []);
});

test('an unrelated Vite project on the same machine is nobody else\'s business', () => {
  const procs = serverTree({ pid: 300, root: 'C:\\work\\some-other-app', ownerPid: 900 });
  assert.deepEqual(orphanedDevServers(procs, REPO, WIN), []);
});

test('the MAIN checkout\'s own server counts, not just a worktree\'s', () => {
  const procs = serverTree({ pid: 400, root: REPO.replaceAll('/', '\\'), ownerPid: 900 });
  assert.equal(orphanedDevServers(procs, REPO, WIN).length, 1);
});

test('a recycled pid that makes the chain loop does not hang the walk', () => {
  const procs = [
    { pid: 500, ppid: 501, name: 'node.exe', command: viteCmd(`${REPO}\\.claude\\worktrees\\z`) },
    { pid: 501, ppid: 502, name: 'cmd.exe', command: 'cmd.exe /d /s /c vite' },
    { pid: 502, ppid: 501, name: 'node.exe', command: NPM_SUPERVISOR },
  ];
  assert.equal(orphanedDevServers(procs, REPO, WIN).length, 1);
});

test('an empty process table reports nothing rather than guessing', () => {
  // The POSIX case and the "could not read the machine" case both land here; every caller of
  // this module fails OPEN by design.
  assert.deepEqual(orphanedDevServers([], REPO), []);
});

// ── THE SAME LEFTOVER ON LINUX AND MACOS (#3052) ──
// An orphan is reparented to init or a subreaper there, never left with a dead parent. The chain
// below is the one `ps` showed on Linux after a Playwright-style detached
// `sh -c 'npm run dev -- --port 5297 --strictPort'` lost its launcher.

const PX = '/home/u/NoaCG-Studio';
const LINUX = { platform: 'linux' };
/** The checkout these tests run in: orphanProcesses only reports this repo's servers. */
const repoRootForTest = () => fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const PX_ARGS = '--host 127.0.0.1 --port 5297 --strictPort';

/** server -> sh -c vite -> npm run dev -> sh -c npm run dev -> `top` (whoever it hangs from now). */
function posixServerTree({ root = `${PX}/.claude/worktrees/feat`, args = PX_ARGS, top, npm = `npm run dev ${args}` } = {}) {
  return [
    { pid: 850, ppid: 849, name: 'node', command: `node ${root}/node_modules/.bin/vite ${args}` },
    { pid: 849, ppid: 837, name: 'sh', command: `sh -c vite ${args}` },
    { pid: 837, ppid: 836, name: npm.split(' ')[0].split('/').pop(), command: npm },
    { pid: 836, ppid: top.pid, name: 'sh', command: `sh -c npm run dev -- ${args}` },
    top,
  ];
}
const INIT = { pid: 1, ppid: 0, name: 'process_api', command: '/process_api --firecracker-init' };

test('POSIX: a dev server whose chain was handed to init is an orphan, and init is never in the chain', onlyPosix, () => {
  const found = orphanedDevServers(posixServerTree({ top: INIT }), PX, LINUX);
  assert.deepEqual(found, [{ pid: 850, root: `${PX}/.claude/worktrees/feat`, chain: [850, 849, 837, 836] }]);
});

test('POSIX: a subreaper such as systemd --user counts as init', onlyPosix, () => {
  const top = { pid: 700, ppid: 1, name: 'systemd', command: '/usr/lib/systemd/systemd --user' };
  assert.equal(orphanedDevServers(posixServerTree({ top }), PX, LINUX).length, 1);
});

test('POSIX: a parent ps cannot see is an owner, never a reason to kill', onlyPosix, () => {
  // `docker exec ... bash` has ppid 0; hidepid hides a root-owned sshd. Neither parent is dead.
  const top = { pid: 610, ppid: 0, name: 'bash', command: 'bash' };
  assert.deepEqual(orphanedDevServers(posixServerTree({ top }), PX, LINUX), []);
});

test('POSIX: a server whose launcher is alive is left alone', onlyPosix, () => {
  for (const top of [
    { pid: 600, ppid: 1, name: 'node', command: `node ${PX}/node_modules/@playwright/test/cli.js test` },
    { pid: 600, ppid: 1, name: 'claude', command: '/opt/node22/bin/claude' },
    { pid: 600, ppid: 1, name: 'tmux:', command: 'tmux: server' },
  ]) assert.deepEqual(orphanedDevServers(posixServerTree({ top }), PX, LINUX), [], top.command);
});

test('POSIX: a shell between the server and its live terminal is part of the chain, not the owner', onlyPosix, () => {
  const procs = posixServerTree({ top: { pid: 610, ppid: 611, name: 'bash', command: '-bash' } });
  procs.push({ pid: 611, ppid: 1, name: 'sshd', command: 'sshd: u@pts/0' });
  assert.deepEqual(orphanedDevServers(procs, PX, LINUX), []);
  procs.pop(); // the terminal went away and bash was handed to init too
  procs.push({ ...INIT });
  procs.find((p) => p.pid === 610).ppid = 1;
  assert.deepEqual(orphanedDevServers(procs, PX, LINUX)[0].chain, [850, 849, 837, 836, 610]);
});

test('POSIX: npm is recognised when its title is not applied', onlyPosix, () => {
  const npm = `node /usr/local/lib/node_modules/npm/bin/npm-cli.js run dev ${PX_ARGS}`;
  assert.equal(orphanedDevServers(posixServerTree({ top: INIT, npm }), PX, LINUX).length, 1);
});

test('POSIX: a container whose entrypoint IS the launch owns its server', onlyPosix, () => {
  for (const top of [
    { pid: 1, ppid: 0, name: 'sh', command: `sh -c npm run dev -- ${PX_ARGS}` },
    { pid: 1, ppid: 0, name: 'docker-init', command: `/sbin/docker-init -- sh -c npm run dev -- ${PX_ARGS}` },
  ]) assert.deepEqual(orphanedDevServers(posixServerTree({ top }), PX, LINUX), [], top.name);
});

test('POSIX: only an e2e server - --strictPort on a reserved port - is ever a candidate', onlyPosix, () => {
  const at = (args) => orphanedDevServers(posixServerTree({ top: INIT, args }), PX, LINUX).length;
  assert.equal(at('--port 5174 --strictPort'), 1);
  assert.equal(at('--port=5175 --strictPort'), 1);
  assert.equal(at('--port 5297'), 0); // no --strictPort
  assert.equal(at('--port 3000 --strictPort'), 0); // not a reserved port
  assert.equal(at('--host 127.0.0.1'), 0); // plain `npm run dev`: vite.config.ts picks the port
});

test('POSIX: the bare vite of the live suite and dev:worktree\'s direct call are covered', onlyPosix, () => {
  const live = [
    { pid: 900, ppid: 899, name: 'node', command: `node ${PX}/node_modules/.bin/vite --port 5175 --strictPort` },
    { pid: 899, ppid: 1, name: 'sh', command: 'sh -c vite --port 5175 --strictPort' },
    INIT,
  ];
  assert.deepEqual(orphanedDevServers(live, PX, LINUX)[0].chain, [900, 899]);
  const worktree = (owner) => [
    { pid: 950, ppid: 940, name: 'node', command: `node ${PX}/node_modules/vite/bin/vite.js --port 5180 --strictPort` },
    ...owner,
    INIT,
  ];
  const devWorktree = { pid: 940, ppid: 1, name: 'node', command: `node ${PX}/scripts/dev-worktree.mjs` };
  assert.deepEqual(orphanedDevServers(worktree([devWorktree]), PX, LINUX), []);
  const leftover = worktree([]).map((p) => (p.pid === 950 ? { ...p, ppid: 1 } : p)); // dev-worktree died
  assert.equal(orphanedDevServers(leftover, PX, LINUX).length, 1);
});

test('POSIX: an unrelated project on a reserved port is nobody else\'s business', onlyPosix, () => {
  for (const root of ['/work/other-app', '/home/u/noacg-studio', 'Last/other-app']) {
    // The last is what `/home/First Last/other-app` splits into: ps does not quote arguments.
    const tree = posixServerTree({ root, top: INIT });
    if (root.startsWith('Last')) tree[0].command = tree[0].command.replace('Last', '/home/First Last');
    // resolve() anchors that fragment in the cwd, so ask as the checkout the cwd is.
    const repo = root.startsWith('Last') ? process.cwd() : PX;
    assert.deepEqual(orphanedDevServers(tree, repo, LINUX), [], root);
  }
});

test('POSIX: orphanProcesses reads its server table, and only while no run is alive', onlyPosix, () => {
  const serverTable = posixServerTree({ root: repoRootForTest(), top: INIT });
  assert.deepEqual(orphanProcesses({ nodes: [], shells: [], table: [], serverTable }).servers.map((s) => s.pid), [850]);
  const run = { pid: 5, ppid: 1, command: 'node node_modules/@playwright/test/cli.js test' };
  assert.deepEqual(orphanProcesses({ nodes: [run], shells: [], table: [], serverTable }).servers, []);
});

test('POSIX: ps output parses into names the chain walk reads', () => {
  const rows = parsePosixProcesses([
    '    1     0 /process_api --firecracker-init',
    '  837   836 npm run dev --host 127.0.0.1 --port 5297 --strictPort',
    '  610     1 -bash',
    '  850   849 node /home/u/NoaCG-Studio/node_modules/.bin/vite --port 5297 --strictPort',
    '',
  ].join('\n'));
  assert.deepEqual(rows.map((r) => [r.pid, r.ppid, r.name]), [[1, 0, 'process_api'], [837, 836, 'npm'], [610, 1, 'bash'], [850, 849, 'node']]);
});

// ── A CODEX DELEGATION'S PROCESS FAMILY ──
//
// This detector KILLS PROCESSES on the machine the owner is working on, so the cases below are
// the guard - the prose in e2e-runs.mjs is not. Every pid and command line here was captured with
// `Get-CimInstance Win32_Process` on 2026-09-09, from the three delegation families that had been
// leaking all day and from the owner's own desktop Codex app running beside them. The start times
// are the measured ones expressed as offsets from a round base, because their exact values mean
// nothing and their ORDER and equality mean everything.
//
// The two shapes that must never be confused are both here, and they look alike on purpose: the
// plugin's `codex.exe` and the desktop app's `codex.exe` differ only in where they live, and both
// families run MCP servers whose parents are already dead.

const T = 1_788_960_000_000;
const at = (seconds) => T + Math.round(seconds * 1000);

const NODE = '"C:\\Program Files\\nodejs\\node.exe"';
const BROKER_CMD =
  `${NODE} C:\\Users\\me\\.claude\\plugins\\cache\\openai-codex\\codex\\1.0.6\\scripts\\app-server-broker.mjs `
  + 'serve --endpoint pipe:\\\\.\\pipe\\cxc-qFSQuA-codex-app-server '
  + '--cwd C:/claude/NoaCG-Studio/.claude/worktrees/agent-a9ad096b88a1d4eb5 '
  + '--pid-file C:\\Users\\me\\AppData\\Local\\Temp\\cxc-qFSQuA\\broker.pid';

/**
 * The plugin's family, exactly as it was found: the broker's own parent gone, the app-server cut
 * off from the broker by the shell that started it, and only `codex.exe` and its MCP server still
 * connected to anything.
 */
const PLUGIN_FAMILY = [
  { pid: 17376, ppid: 17764, name: 'node.exe', command: BROKER_CMD, createdMs: at(0) },
  { pid: 5320, ppid: 34364, name: 'node.exe', command: `${NODE} C:\\Users\\me\\AppData\\Roaming\\npm/node_modules/@openai/codex/bin/codex.js app-server`, createdMs: at(0.3) },
  { pid: 31132, ppid: 5320, name: 'codex.exe', command: 'C:\\Users\\me\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\node_modules\\@openai\\codex-win32-x64\\vendor\\x86_64-pc-windows-msvc\\bin\\codex.exe app-server', createdMs: at(0.6) },
  { pid: 26952, ppid: 31132, name: 'node.exe', command: `${NODE} ./mcp/server.mjs`, createdMs: at(2) },
  { pid: 30928, ppid: 36352, name: 'node.exe', command: '"node" "C:\\Users\\me\\AppData\\Local\\npm-cache\\_npx\\9833c18b2d85bc59\\node_modules\\.bin\\\\..\\@playwright\\mcp\\cli.js"', createdMs: at(2.4) },
];

/** The owner's desktop Codex app, and the MCP server it is running. Never a candidate. */
const DESKTOP_FAMILY = [
  { pid: 6120, ppid: 4, name: 'explorer.exe', command: 'C:\\Windows\\Explorer.EXE', createdMs: at(-600) },
  { pid: 25708, ppid: 6120, name: 'ChatGPT.exe', command: '"C:\\Program Files\\WindowsApps\\OpenAI.Codex_26.901.6511.0_x64__2p2nqsd0c76g0\\app\\ChatGPT.exe"', createdMs: at(-300) },
  { pid: 20136, ppid: 25708, name: 'codex.exe', command: 'C:\\Users\\me\\AppData\\Local\\OpenAI\\Codex\\bin\\8e5b6932251c2c1c\\codex.exe -c features.code_mode_host=true app-server', createdMs: at(-290) },
  { pid: 10476, ppid: 20136, name: 'node.exe', command: `${NODE} ./mcp/server.mjs`, createdMs: at(-280) },
];

const MACHINE = [...PLUGIN_FAMILY, ...DESKTOP_FAMILY];

/** What the launch wrote down: the broker and the app-server, recorded while the link was alive. */
function record({ jobs = [{ id: 'task-mtu4yl9y-g6jc21', finished: true }], owned, launcher = null } = {}) {
  return {
    workspace: 'C:/claude/NoaCG-Studio/.claude/worktrees/agent-a9ad096b88a1d4eb5',
    endpoint: 'pipe:\\\\.\\pipe\\cxc-qFSQuA-codex-app-server',
    jobs,
    launcher,
    owned: owned ?? [
      { pid: 17376, createdMs: at(0), what: 'the broker' },
      { pid: 5320, createdMs: at(0.3), what: 'the codex app-server' },
    ],
  };
}

const killed = (trees) => trees.flatMap((tree) => tree.kill.map((p) => p.pid));

test('a finished delegation gives up the tree it recorded, and everything below it', () => {
  const [tree] = orphanedCodexTrees(MACHINE, [record()]);
  // 31132 and 26952 were never recorded: they are reached as living descendants of the recorded
  // app-server, which is the only way MCP servers started after the last snapshot are collected.
  assert.deepEqual(new Set(tree.kill.map((p) => p.pid)), new Set([17376, 5320, 31132, 26952]));
  assert.equal(tree.waiting, null);
  // Youngest first: a parent is never signalled before the children it started.
  assert.deepEqual(tree.kill.map((p) => p.pid), [26952, 31132, 5320, 17376]);
});

test('one unfinished delegation keeps the whole family, and says so for each pid', () => {
  // One broker serves every delegation in a workspace - measured, two jobs 100 s apart sharing
  // one codex.exe - so a single job still running holds all of it.
  const [tree] = orphanedCodexTrees(MACHINE, [record({
    jobs: [{ id: 'done', finished: true }, { id: 'running', finished: false }],
  })]);
  assert.deepEqual(tree.kill, []);
  assert.deepEqual(new Set(tree.kept.map((k) => k.pid)), new Set([17376, 5320, 31132, 26952]));
  assert.match(tree.kept[0].why, /have not finished/);
});

test('a recorded pid that now belongs to something else is kept, never killed', () => {
  // THE REASON THE RECORD CARRIES A START TIME. Windows hands a dead process's number to the next
  // one that asks, and hours pass between the recording and the sweep.
  const [tree] = orphanedCodexTrees(MACHINE, [record({
    owned: [{ pid: 17376, createdMs: at(-99), what: 'the broker' }],
  })]);
  assert.deepEqual(tree.kill, []);
  assert.equal(tree.kept.length, 1);
  assert.match(tree.kept[0].why, /pid was reused/);
});

test('a record that names the desktop Codex app is refused, delegation finished or not', () => {
  // The guard that matters most. A record can only name these pids if something has gone wrong,
  // which is exactly when it must hold: closing them closes the application he works in.
  const trees = orphanedCodexTrees(MACHINE, [record({
    owned: [
      { pid: 10476, createdMs: at(-280), what: 'an MCP server' },
      { pid: 20136, createdMs: at(-290), what: 'codex.exe' },
      { pid: 25708, createdMs: at(-300), what: 'the app itself' },
    ],
  })]);
  assert.deepEqual(killed(trees), []);
  for (const kept of trees[0].kept) assert.match(kept.why, /desktop Codex app/);
});

test('the desktop app is recognised from any depth, and the plugin\'s codex.exe is not', () => {
  assert.equal(underDesktopCodex(10476, MACHINE), true, 'an MCP server three levels down');
  assert.equal(underDesktopCodex(20136, MACHINE), true, 'its own codex.exe, by path');
  assert.equal(underDesktopCodex(25708, MACHINE), true, 'the application itself');
  assert.equal(underDesktopCodex(31132, MACHINE), false, 'the plugin\'s codex.exe is a different binary');
  assert.equal(underDesktopCodex(26952, MACHINE), false, 'and so is the MCP server under it');
  assert.equal(underDesktopCodex(99999, MACHINE), false, 'a pid that is not there at all');
});

test('a pid reused as a "parent" does not attach one family to another', () => {
  // 5320 died and its number went to a process that started later; the table still says the
  // app-server's parent is 5320. Following that link would walk from the desktop app's tree into
  // the plugin's, in either direction.
  const table = [
    { pid: 5320, ppid: 25708, name: 'node.exe', command: 'something else entirely', createdMs: at(60) },
    ...PLUGIN_FAMILY.filter((p) => p.pid !== 5320),
    ...DESKTOP_FAMILY,
  ];
  assert.deepEqual(ancestorsOf(31132, table).map((p) => p.pid), [], 'the walk up stops at the impostor');
  assert.deepEqual(descendantsOf([5320], table).map((p) => p.pid), [], 'and so does the walk down');
});

test('nothing is a candidate without a record, and a record proves nothing without a table', () => {
  assert.deepEqual(orphanedCodexTrees(MACHINE, []), [], 'no record, no candidate');
  assert.deepEqual(killed(orphanedCodexTrees([], [record()])), [], 'no table, no candidate');
});

test('a launch that never registered a delegation is kept until its launcher gives up', () => {
  const owned = [{ pid: 17376, createdMs: at(0), what: 'the broker' }];
  const stillLaunching = record({ jobs: [], owned, launcher: { pid: 6120, createdMs: at(-600) } });
  assert.deepEqual(killed(orphanedCodexTrees(MACHINE, [stillLaunching])), [], 'somebody is still waiting for it');
  const abandoned = record({ jobs: [], owned, launcher: null });
  assert.deepEqual(killed(orphanedCodexTrees(MACHINE, [abandoned])), [17376], 'the launch timed out');
});

test('a delegation launched from a subdirectory still belongs to its worktree', () => {
  // The recorded workspace is the directory the launch was MADE in, not one that was chosen, so
  // `/rescue` run from `<worktree>/cli` records that. A worktree-scoped sweep that compared paths
  // for equality would leave exactly the family whose directory is about to be deleted.
  const worktree = 'C:/claude/NoaCG-Studio/.claude/worktrees/agent-a9ad096b88a1d4eb5';
  assert.equal(withinRoot(worktree, worktree), true);
  assert.equal(withinRoot(`${worktree}/cli`, worktree), true);
  assert.equal(withinRoot(worktree.replaceAll('/', '\\'), worktree), true, 'either spelling of the same path');
  assert.equal(withinRoot(`${worktree}-2`, worktree), false, 'a sibling is not inside it');
  assert.equal(withinRoot('C:/claude/NoaCG-Studio', worktree), false, 'and neither is its parent');
  assert.equal(withinRoot(null, worktree), false);
});

test('an unfinished delegation is COUNTED, so a caller can act on it without reading prose', () => {
  const [busy] = orphanedCodexTrees(MACHINE, [record({
    jobs: [{ id: 'done', finished: true }, { id: 'running', finished: false }],
  })]);
  assert.equal(busy.unfinished, 1, 'what a worktree removal reads before deleting the directory');
  const [idle] = orphanedCodexTrees(MACHINE, [record()]);
  assert.equal(idle.unfinished, 0);
});

test('a process that has already exited is neither killed nor reported as kept', () => {
  const [tree] = orphanedCodexTrees(MACHINE, [record({
    owned: [{ pid: 424242, createdMs: at(0), what: 'the broker' }],
  })]);
  assert.deepEqual(tree.kill, []);
  assert.deepEqual(tree.kept, []);
});

// Controlled evidence, not a replay of the historical incident. Every fixture has the full
// process identity and cumulative CPU counters the OS sampler supplies.
function diagnosticFixture() {
  const run = { pid: 42, startedAt: 1000, kind: 'run', root: 'fixture' };
  const row = { pid: 42, ppid: 1, createdMs: 1000, cpuSeconds: 1.7, name: 'node.exe' };
  return { run, before: { at: 800000, complete: true, processes: [{ ...row }] },
    after: { at: 805000, complete: true, processes: [{ ...row }] } };
}

test('idle suspicion carries delta, age and descendants without declaring an orphan', () => {
  const { run, before, after } = diagnosticFixture();
  const [answer] = diagnoseHolders([run], before, after);
  assert.equal(answer.status, 'suspected-idle');
  assert.equal(answer.cpuDeltaSeconds, 0);
  assert.equal(answer.ageMs, 804000);
  assert.equal(answer.descendantCount, 0);
  assert.match(describeHolderDiagnostics([answer]), /CPU delta 0.000s over 5000ms/);
  assert.match(answer.reason, /not an orphan/);
  assert.equal(Object.hasOwn(answer, 'kill'), false);
});

test('young, CPU-active, browser-active and other-holder waits are preserved', () => {
  for (const kind of ['young', 'cpu-active', 'browser-active', 'waiting']) {
    const { run, before, after } = diagnosticFixture();
    const runs = [run];
    if (kind === 'young') { before.at = 10000; after.at = 15000; }
    if (kind === 'cpu-active') after.processes[0].cpuSeconds += 1;
    if (kind === 'browser-active') {
      for (const sample of [before, after]) sample.processes.push({ pid: 43, ppid: 42, createdMs: 2000, cpuSeconds: 0, name: 'chrome-headless-shell.exe' });
    }
    if (kind === 'waiting') {
      runs.push({ ...run, pid: 41, startedAt: 500 });
      for (const sample of [before, after]) sample.processes.push({ ...sample.processes[0], pid: 41, createdMs: 500 });
    }
    assert.equal(diagnoseHolders(runs, before, after)[0].status, kind);
  }
});

test('active non-browser descendants prevent idle suspicion too', () => {
  const { run, before, after } = diagnosticFixture();
  before.processes.push({ pid: 43, ppid: 42, createdMs: 2000, cpuSeconds: 0, name: 'node.exe' });
  after.processes.push({ ...before.processes[1], cpuSeconds: 1 });
  assert.equal(diagnoseHolders([run], before, after)[0].status, 'cpu-active');
});

test('missing, recycled, inaccessible, changed and invalid evidence remains unknown', () => {
  const cases = [
    (f) => { f.before = null; },
    (f) => { f.after.complete = false; },
    (f) => { f.after.processes = []; },
    (f) => { f.after.processes[0].cpuSeconds = null; },
    (f) => { f.after.processes[0].cpuSeconds = -1; },
    (f) => { f.after.processes[0].cpuSeconds = 1; },
    (f) => { f.after.processes[0].createdMs += 1; },
    (f) => { f.before.processes[0].createdMs = null; },
    (f) => { f.run.startedAt = null; },
    (f) => { f.after.at = f.before.at; },
    (f) => { f.after.at += 200000; },
    (f) => { f.after.processes.push({ pid: 43, ppid: 42, createdMs: 2000, cpuSeconds: 0, name: 'node.exe' }); },
    (f) => { for (const sample of [f.before, f.after]) sample.processes.push({ pid: 43, ppid: 42, createdMs: 2000, cpuSeconds: null, name: 'node.exe' }); },
    (f) => { for (const sample of [f.before, f.after]) sample.processes.push({ pid: 43, ppid: 42, createdMs: 500, cpuSeconds: 0, name: 'node.exe' }); },
  ];
  for (const alter of cases) {
    const f = diagnosticFixture(); alter(f);
    assert.equal(diagnoseHolders([f.run], f.before, f.after)[0].status, 'unknown', String(alter));
  }
});

test('self-waits and unconfirmed other-holder identities cannot excuse idle', () => {
  const { run, before, after } = diagnosticFixture();
  assert.equal(diagnoseHolders([{ ...run, kind: 'sweep' }], before, after)[0].status, 'suspected-idle');
  assert.equal(diagnoseHolders([run, { ...run, pid: 41 }], before, after)[0].status, 'suspected-idle');
  assert.equal(diagnoseHolders([run, run], before, after)[0].status, 'suspected-idle');
});

test('orphan cleanup preserves both live sweeps and CLIs regardless of idle evidence', () => {
  for (const command of ['node scripts/l3-sweep.mjs', 'node /repo/node_modules/@playwright/test/cli.js test']) {
    const { run, before, after } = diagnosticFixture();
    const [diagnostic] = diagnoseHolders([run], before, after);
    const answer = orphanProcesses({ nodes: [{ ...run, command, diagnostic }],
      shells: [{ pid: 43, mb: 10 }], table: [] });
    assert.deepEqual(answer, { workers: [], shells: [], servers: [], codexTrees: [] });
  }
  assert.deepEqual(orphanProcesses({ nodes: [], shells: [{ pid: 43, mb: 10 }], table: [] }).shells, [{ pid: 43, mb: 10 }]);
});

test('missing samples print unknown descendant/browser observations, never a zero count', () => {
  const { run, after } = diagnosticFixture();
  const answers = diagnoseHolders([run], null, after);
  assert.match(describeHolderDiagnostics(answers), /descendants unknown, browsers unknown/);
});

test('POSIX: the real process table keeps whole command lines, whatever $COLUMNS says', onlyPosix, async () => {
  const marker = `e2e-runs-width-${'x'.repeat(200)}-end`;
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)', marker], { stdio: 'ignore', windowsHide: true });
  const columns = process.env.COLUMNS;
  process.env.COLUMNS = '40';
  try {
    await new Promise((done) => setTimeout(done, 200));
    const row = posixProcesses().find((p) => p.pid === child.pid);
    assert.ok(row?.command.endsWith(marker), row?.command);
  } finally {
    if (columns === undefined) delete process.env.COLUMNS; else process.env.COLUMNS = columns;
    child.kill();
  }
});
