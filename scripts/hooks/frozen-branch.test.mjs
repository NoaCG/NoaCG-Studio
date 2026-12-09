// A queued branch is frozen, verified the way docs/MISTAKE_TRIGGERS.md asks: real event JSON into
// the REAL guard files, against a throwaway git repository and a throwaway job store
// (NOACG_JOBS_DIR), so nothing here can touch the live queue. Pinned: a waiting or running
// landing refuses both a commit and an edit in that branch's checkout, and the refusal names the
// job and the way out; a landed, failed or cancelled job frees the branch; main and a detached
// HEAD are never frozen; no store at all fails open.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { runHook } from './test-lib.mjs';
import { frozenMessage } from './frozen-branch.mjs';

const COMMIT = new URL('./guard-command.mjs', import.meta.url);
const EDIT = new URL('./guard-edit.mjs', import.meta.url);

const git = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};

/** A fresh repository on branch `claude/frozen`, and an empty job store beside it. */
function scene() {
  const root = mkdtempSync(join(tmpdir(), 'frozen-'));
  const repo = join(root, 'repo');
  const store = join(root, 'jobs');
  mkdirSync(repo);
  mkdirSync(join(store, 'logs'), { recursive: true });
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'root');
  git(repo, 'checkout', '-q', '-b', 'claude/frozen');
  writeFileSync(join(repo, 'note.txt'), 'x\n');
  return { root, repo, store };
}

function job(store, state, id = 'j-9001') {
  writeFileSync(join(store, `${id}.json`), JSON.stringify({
    id, kind: 'merge', branch: 'claude/frozen', state,
    command: 'node scripts/auto-merge.mjs --branch claude/frozen --expect-sha 0123456789abcdef',
    enqueuedAt: Date.now() - 60_000, startedAt: state === 'running' ? Date.now() - 30_000 : null,
    finishedAt: ['done', 'failed', 'cancelled'].includes(state) ? Date.now() - 1_000 : null,
    exitCode: state === 'done' ? 0 : state === 'failed' ? 1 : null,
  }));
}

const commitEvent = (repo) => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd: repo, tool_input: { command: 'git commit -m "more"' } });
const editEvent = (repo) => ({ hook_event_name: 'PreToolUse', tool_name: 'Edit', cwd: repo, tool_input: { file_path: join(repo, 'note.txt'), old_string: 'x', new_string: 'y' } });

test('a waiting landing freezes the branch: commit and edit are both refused, naming the job and the way out', () => {
  const { root, repo, store } = scene();
  try {
    job(store, 'waiting');
    const env = { NOACG_JOBS_DIR: store };
    const commit = runHook(COMMIT, commitEvent(repo), env, { cwd: repo });
    assert.equal(commit.status, 2, commit.message);
    assert.match(commit.message, /claude\/frozen is FROZEN - landing job j-9001 is waiting/);
    assert.match(commit.message, /node scripts\/jobs\.mjs cancel j-9001/);
    const edit = runHook(EDIT, editEvent(repo), env, { cwd: repo });
    assert.equal(edit.status, 2, edit.message);
    assert.match(edit.message, /Editing note\.txt/i);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a running landing freezes too, and says to let it finish', () => {
  const { root, repo, store } = scene();
  try {
    job(store, 'running');
    const commit = runHook(COMMIT, commitEvent(repo), { NOACG_JOBS_DIR: store }, { cwd: repo });
    assert.equal(commit.status, 2);
    assert.match(commit.message, /Let j-9001 finish/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a landed, failed or cancelled job frees the branch', () => {
  for (const state of ['done', 'failed', 'cancelled']) {
    const { root, repo, store } = scene();
    try {
      job(store, state);
      assert.equal(runHook(COMMIT, commitEvent(repo), { NOACG_JOBS_DIR: store }, { cwd: repo }).status, 0, state);
      assert.equal(runHook(EDIT, editEvent(repo), { NOACG_JOBS_DIR: store }, { cwd: repo }).status, 0, state);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test('main and a detached HEAD are never frozen, and an empty store fails open', () => {
  const { root, repo, store } = scene();
  try {
    job(store, 'waiting');
    git(repo, 'checkout', '-q', 'main');
    assert.equal(runHook(COMMIT, commitEvent(repo), { NOACG_JOBS_DIR: store }, { cwd: repo }).status, 0);
    git(repo, 'checkout', '-q', '--detach');
    assert.equal(runHook(EDIT, editEvent(repo), { NOACG_JOBS_DIR: store }, { cwd: repo }).status, 0);
    git(repo, 'checkout', '-q', 'claude/frozen');
    assert.equal(runHook(COMMIT, commitEvent(repo), { NOACG_JOBS_DIR: join(root, 'nowhere') }, { cwd: repo }).status, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('frozenMessage names the job, the state, and the way out', () => {
  const waiting = frozenMessage({ branch: 'claude/x', job: { id: 'j-1', state: 'waiting' }, what: 'commit' });
  assert.match(waiting, /^Blocked: claude\/x is FROZEN - landing job j-1 is waiting/);
  assert.match(waiting, /cancel j-1/);
  const running = frozenMessage({ branch: 'claude/x', job: { id: 'j-2', state: 'running' }, what: 'src/a.ts' });
  assert.match(running, /editing src\/a\.ts/i);
  assert.match(running, /Let j-2 finish/);
});

test('the frozen rule judges the checkout the commit lands in, however the command names it', () => {
  // Measured 2026-12-08: a session whose own branch had a live landing was refused a commit in a
  // separate scratch worktree, named by `git -C` or a Git Bash `/c/...` path.
  const { root, repo, store } = scene();
  const scratch = join(root, 'scratch');
  try {
    job(store, 'waiting');
    mkdirSync(scratch);
    git(scratch, 'init', '-q', '-b', 'claude/scratch');
    const env = { NOACG_JOBS_DIR: store };
    const fromFrozen = (command) => runHook(COMMIT, { ...commitEvent(repo), tool_input: { command } }, env, { cwd: repo });
    const fwd = scratch.replaceAll('\\', '/');
    const allowed = [`git -C ${fwd} commit -m x`, `cd ${fwd} && git commit -m x`, 'node -e "console.log(\'git commit\')"'];
    if (process.platform === 'win32') {
      const gitBash = fwd.replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`);
      allowed.push(`cd ${gitBash} && git commit -m x`, `git -C ${gitBash} commit -m x`);
    }
    for (const command of allowed) assert.equal(fromFrozen(command).status, 0, command);

    // Strict the other way: a commit that lands in the frozen checkout is refused however it is
    // reached, including after a git -C elsewhere earlier in the same line.
    const repoFwd = repo.replaceAll('\\', '/');
    const scratchEvent = (command) => ({ ...commitEvent(scratch), tool_input: { command } });
    for (const command of [`git -C ${repoFwd} commit -m x`, `cd ${repoFwd} && git commit -m x`]) {
      assert.equal(runHook(COMMIT, scratchEvent(command), env, { cwd: scratch }).status, 2, command);
    }
    assert.equal(fromFrozen(`git -C ${fwd} status && git commit -m x`).status, 2);

    // A quoted -C path holding spaces is one path: the commit it names is still judged (#3356).
    const spaced = join(root, 'frozen with spaces');
    mkdirSync(spaced);
    git(spaced, 'init', '-q', '-b', 'claude/frozen');
    git(spaced, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'root');
    const spacedFwd = spaced.replaceAll('\\', '/');
    for (const command of [`git -C "${spacedFwd}" commit -m x`, `git -C '${spacedFwd}' commit -m x`]) {
      assert.equal(runHook(COMMIT, scratchEvent(command), env, { cwd: scratch }).status, 2, command);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
