// The command guard refuses the whole default browser suite typed straight into the shell, since it
// runs on GitHub Actions; a run naming its specs, and a queued job, pass this rule. Real event JSON
// into the real hook (test-lib.mjs); the hook only answers, so nothing here starts a browser.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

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
  for (const command of ['cat .env', 'Get-Content .env.local', 'printenv']) {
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
  assert.doesNotMatch(allowed.message, /Co-Authored-By trailers|em-dash/, allowed.message);
  // A message written to a file in the same command and committed with -F is still the message.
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
