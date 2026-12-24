// The command guard refuses the whole default browser suite typed straight into the shell, since it
// runs on GitHub Actions; a run naming its specs, and a queued job, pass this rule. Real event JSON
// into the real hook (test-lib.mjs); the hook only answers, so nothing here starts a browser.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { configPorts, e2eRunConfigs } from './e2e-port.mjs';
import { runHook } from './test-lib.mjs';

const GUARD = new URL('./guard-command.mjs', import.meta.url);
const bash = (command) => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd: process.cwd(), tool_input: { command } });

test('the whole default suite is refused in the shell, and points at GitHub Actions', () => {
  for (const command of ['npm run test:e2e', 'npm run test:e2e:queued', 'npx playwright test']) {
    const run = runHook(GUARD, bash(command));
    assert.equal(run.status, 2, `${command} was allowed`);
    assert.match(run.message, /whole browser suite runs on GitHub Actions/);
  }
});

// docs/work-specs/agent-lifecycle AC-1: the 2026-10-09 loop is refused with how to add a limit, in
// the foreground and in the background, and the same loop under `timeout` runs, then fails when
// its time runs out - the failure is how its agent is told.
const hasBash = spawnSync('bash', ['-c', 'command -v timeout'], { windowsHide: true }).status === 0;

test('a wait with no time limit is refused, and says how to add one', () => {
  const loop = 'until docker info >/dev/null 2>&1; do sleep 5; done';
  for (const event of [bash(loop), { ...bash(loop), tool_input: { command: loop, run_in_background: true } }]) {
    const run = runHook(GUARD, event);
    assert.equal(run.status, 2, 'the endless wait was allowed');
    assert.match(run.message, /no time limit/);
    assert.match(run.message, /timeout 600 bash -c/);
  }
  const powershell = { ...bash('while (-not (Test-Path ready)) { Start-Sleep 5 }'), tool_name: 'PowerShell' };
  assert.equal(runHook(GUARD, powershell).status, 2);
  assert.equal(runHook(GUARD, bash("timeout 7200 bash -c 'until docker info; do sleep 5; done'")).status, 2, 'two hours is not one wait');
});

test('the same wait under a limit runs, and fails when the limit runs out', { skip: !hasBash && 'no bash with timeout here' }, () => {
  const bounded = "timeout 2 bash -c 'until noacg-not-a-command >/dev/null 2>&1; do sleep 1; done'";
  const allowed = runHook(GUARD, bash(bounded));
  assert.equal(allowed.status, 0, allowed.message);
  const started = Date.now();
  const res = spawnSync('bash', ['-c', bounded], { encoding: 'utf8', windowsHide: true, timeout: 30_000 });
  assert.equal(res.status, 124, 'a wait that runs out exits with a failure');
  assert.ok(Date.now() - started < 15_000, 'and it ends when its limit does');
});

test('naming specs or enqueueing is not refused as a whole-suite run', () => {
  for (const command of ['npm run test:e2e:queued -- e2e/project.spec.ts e2e/wizard.spec.ts', 'npm run queue -- "npm run test:e2e"']) {
    assert.doesNotMatch(runHook(GUARD, bash(command)).message, /whole browser suite/, command);
  }
});

test('a command that prints a .env file is refused, and points at the configured test accounts (#1281)', () => {
  for (const command of ['cat .env', 'Get-Content .env.local', 'printenv', 'cat <<EOF\n$(cat .env)\nEOF', 'bash <<< "cat .env"']) {
    const run = runHook(GUARD, bash(command));
    assert.equal(run.status, 2, `${command} was allowed`);
    assert.match(run.message, /\.github\/workflows\/configured-suite\.yml/);
  }
  const loads = runHook(GUARD, bash('node --env-file=.env -e "process.exit(process.env.SUPABASE_URL ? 0 : 1)"'));
  assert.equal(loads.status, 0, loads.message);
});

test('the browser memory the guard reads (#920) never stops an ordinary command, even torn', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'noacg-jobs-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'browser-commands.json'), '{"commands": [');
  for (const env of [{ NOACG_JOBS_DIR: dir }, { NOACG_JOBS_DIR: join(dir, 'missing') }]) {
    const run = runHook(GUARD, bash('node scripts/before-after.mjs'), env);
    assert.equal(run.status, 0, run.message);
  }
});

// The 2026-12-03 cloud test wave: its coordinator was refused for a report, written by a heredoc
// before its commit, that quoted the trailer rule. Only the commit and what follows it is the message.
test('the trailer and dash checks read the commit message, not text written before it', () => {
  const trailer = 'Co-Authored-By: someone <a@b.c>';
  const refused = runHook(GUARD, bash(`git commit -m "Fix the parser\n\n${trailer}"`));
  assert.equal(refused.status, 2, 'a trailer in the message was allowed');
  assert.match(refused.message, /never carry Co-Authored-By/);
  const report = `cat > notes.md <<'EOF'\nThe hook refuses ${trailer} and — in messages.\nEOF\ngit commit -m "Add the notes"`;
  const allowed = runHook(GUARD, bash(report));
  assert.doesNotMatch(allowed.message, /Co-Authored-By or|em-dash/, allowed.message);
  // A message written to a file in the same command and committed with -F is still the message.
  // A link to the session that wrote the commit is refused the same way (#3981).
  for (const command of [
    'git commit -m "Fix the parser\n\nClaude-Session: https://example.test/s/1"',
    "git commit -F - <<'EOF'\nFix the parser\n\nClaude-Session: https://example.test/s/1\nEOF",
    'git commit -m "Fix the parser" --trailer "Claude-Session=https://example.test/s/1"',
  ]) {
    const run = runHook(GUARD, bash(command));
    assert.equal(run.status, 2, `${command} was allowed`);
    assert.match(run.message, /Claude-Session trailers/);
  }
  const viaFile = `cat > msg.txt <<'EOF'\nFix the parser\n\n${trailer}\nEOF\ngit commit -F msg.txt`;
  assert.equal(runHook(GUARD, bash(viaFile)).status, 2, 'a trailer written to the -F file was allowed');
});

// A cloud session's machine is its own and runs no landing queue, so its primary checkout is where
// it works; on the laptop that checkout stays main's.
test('a branch in the primary checkout is refused on the laptop and allowed in a cloud session', () => {
  const common = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8', windowsHide: true });
  const primary = join(common.stdout.trim(), '..');
  const command = `git -C "${primary}" switch -c claude/x-probe origin/main`;
  assert.match(runHook(GUARD, bash(command), { CLAUDE_CODE_REMOTE: '' }).message, /PRIMARY checkout/);
  assert.doesNotMatch(runHook(GUARD, bash(command), { CLAUDE_CODE_REMOTE: 'true' }).message, /PRIMARY checkout/);
});

// Issue #2503: the port check judges each run by the port its config's own server binds, so a
// busy live port refuses every spelling that starts a live-port run and a busy offline port
// refuses only the runs that use it.
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const LIVE_CONFIGS = [
  'playwright.live.config.ts',
  'playwright.endurance.config.ts',
  'e2e/endurance/editor-projects.config.ts',
  'playwright.instrument.config.ts',
  'e2e/configured/measure/measure.config.ts',
];

test('every config on disk is judged by the port its own server binds', () => {
  // A config added later is classified here too, so one judged against the wrong port fails
  // this test instead of a run dying at --strictPort. The reading below is independent of the
  // classifier's: a config binds the live port when it names livePort() and never devPort(), or
  // when it imports the live config (instrument and measure spread its webServer).
  const configs = globSync('**/*.config.ts', { cwd: ROOT, exclude: ['node_modules/**', 'dist/**'] });
  for (const name of configs) {
    const text = readFileSync(join(ROOT, name), 'utf8');
    const live = (/livePort\(/.test(text) && !/devPort\(/.test(text)) || /from ['"][./]*playwright\.live\.config['"]/.test(text);
    assert.equal(configPorts(ROOT, name).includes('live'), live, `${name} is judged against the wrong port`);
  }
  for (const name of LIVE_CONFIGS) assert.deepEqual(configPorts(ROOT, name), ['live'], name);
  for (const name of ['playwright.config.ts', 'playwright.catalog.config.ts']) assert.deepEqual(configPorts(ROOT, name), ['offline'], name);
});

test('the config is read where Playwright reads it, not anywhere in the text', () => {
  assert.deepEqual(e2eRunConfigs('npx playwright test e2e/a.spec.ts --grep "playwright.live.config"', ROOT), ['playwright.config.ts']);
  assert.deepEqual(e2eRunConfigs('npx playwright test -c e2e/endurance/editor-projects.config.ts', ROOT), ['e2e/endurance/editor-projects.config.ts']);
  assert.deepEqual(e2eRunConfigs('grep -n "x\\|npx playwright test" f', ROOT), []);
  assert.deepEqual(e2eRunConfigs('npx playwright test --list --config=playwright.live.config.ts', ROOT), []);
  assert.deepEqual(e2eRunConfigs('npm run endurance:election', ROOT), ['playwright.endurance.config.ts']);
  // A separator inside a quoted argument does not end the invocation.
  assert.deepEqual(e2eRunConfigs('npx playwright test --grep "a|b" --config=playwright.live.config.ts', ROOT), ['playwright.live.config.ts']);
  assert.deepEqual(e2eRunConfigs("npx playwright test --grep 'a && b' -c playwright.endurance.config.ts", ROOT), ['playwright.endurance.config.ts']);
  // A unit test that holds a Playwright argument list as data starts no run.
  assert.deepEqual(e2eRunConfigs('npm run test:e2e-affected', ROOT), []);
  assert.deepEqual(e2eRunConfigs('node --test scripts/e2e-affected.test.mjs', ROOT), []);
  assert.deepEqual(e2eRunConfigs('node scripts/e2e-affected.test.mjs', ROOT), []);
  assert.deepEqual(e2eRunConfigs('npx playwright test -cplaywright.live.config.ts', ROOT), ['playwright.live.config.ts']);
  // The last --config wins, as in Playwright.
  assert.deepEqual(e2eRunConfigs('npm run test:e2e:live -- --config=playwright.config.ts', ROOT), ['playwright.config.ts']);
  // A config this cannot read is checked against both ports rather than neither.
  assert.deepEqual(configPorts(ROOT, '../elsewhere/playwright.live.config.ts'), ['offline', 'live']);
  assert.deepEqual(configPorts(ROOT, 'playwright.production.config.ts'), []);
});

/** A port n with n + 1 free too, so DEV_PORT=n gives this test both ports to itself. */
async function freePair() {
  for (;;) {
    const probe = await listen(0);
    const port = probe.address().port;
    await new Promise((resolve) => probe.close(resolve));
    // Ephemeral ports can all share one parity, so try the pair on either side of the one given.
    for (const n of [port - 1, port]) {
      const pair = await Promise.all([listen(n), listen(n + 1)].map((p) => p.catch(() => null)));
      await Promise.all(pair.filter(Boolean).map((server) => new Promise((resolve) => server.close(resolve))));
      if (pair.every(Boolean)) return n;
    }
  }
}

async function listen(port) {
  const server = createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  return server;
}

test('a busy live port refuses the live-port runs, and a busy offline port the offline ones', async (t) => {
  // devPorts() rewrites this gitignored record when DEV_PORT is set; put the checkout's back.
  const record = join(ROOT, '.claude', 'dev-port.json');
  const saved = existsSync(record) ? readFileSync(record, 'utf8') : null;
  t.after(() => (saved === null ? rmSync(record, { force: true }) : writeFileSync(record, saved)));

  const n = await freePair();
  // Another browser job on the machine is a different refusal; this test is about the port.
  const run = (command) => runHook(GUARD, bash(`NOACG_ALLOW_PARALLEL_E2E=1 ${command}`), { DEV_PORT: String(n) });
  const liveRuns = [
    ...LIVE_CONFIGS.map((config) => `npx playwright test --config=${config}`),
    'npx playwright test --config playwright.instrument.config.ts',
    'npx playwright test -c e2e/configured/measure/measure.config.ts',
    'npm run test:e2e:live',
    'npm run endurance:election',
    'npm run qualify:editor-projects',
    'node scripts/endurance-election.mjs',
    'node scripts/editor-projects-qualification.mjs',
    'bash -c "npx playwright test --config=playwright.endurance.config.ts"',
  ];
  // A config path this cannot read from the checkout is checked against both ports.
  const unresolved = 'cd e2e && npx playwright test -c ../playwright.live.config.ts';
  const offlineRuns = ['npx playwright test e2e/a.spec.ts', 'npx playwright test e2e/a.spec.ts --grep "playwright.live.config"', 'npm run test:e2e:catalog'];

  const live = await listen(n + 1);
  try {
    for (const command of [...liveRuns, unresolved]) assert.match(run(command).message, new RegExp(`listening on port ${n + 1} - the live e2e port`), command);
    for (const command of offlineRuns) assert.doesNotMatch(run(command).message, /already listening on port/, command);
  } finally {
    await new Promise((resolve) => live.close(resolve));
  }

  const offline = await listen(n);
  try {
    for (const command of [...offlineRuns, unresolved]) assert.match(run(command).message, new RegExp(`listening on port ${n} - the offline e2e port`), command);
    for (const command of liveRuns) assert.doesNotMatch(run(command).message, /already listening on port/, command);
  } finally {
    await new Promise((resolve) => offline.close(resolve));
  }
});
