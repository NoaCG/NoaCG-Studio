// A stale local main at session start (#2324): each shape it arrives in, against real repositories.

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { realignStaleMain } from './stale-main.mjs';
import { reattachMainIfSafe } from './reattach-main.mjs';

const run = (cwd, ...args) => {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (res.status !== 0) throw new Error(`git ${args.join(' ')}: ${res.stderr}`);
  return res.stdout.trim();
};

function identity(dir) {
  run(dir, 'config', 'user.email', 'test@example.com');
  run(dir, 'config', 'user.name', 'test');
}

/**
 * An origin with two commits and a clone whose local main is one commit behind it, checked out in
 * the clone (the primary checkout). `onBranch` parks the clone on a feature branch instead, so main
 * is a ref no checkout holds.
 */
function clone({ onBranch = false } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'stale-main-'));
  const origin = join(base, 'origin');
  mkdirSync(origin);
  run(origin, 'init', '-q', '-b', 'main');
  identity(origin);
  writeFileSync(join(origin, 'package-lock.json'), '{"v":1}\n');
  run(origin, 'add', '.');
  run(origin, 'commit', '-q', '-m', 'one');
  const primary = join(base, 'primary');
  run(base, 'clone', '-q', origin, primary);
  identity(primary);
  writeFileSync(join(origin, 'notes.txt'), 'two\n');
  run(origin, 'add', '.');
  run(origin, 'commit', '-q', '-m', 'two');
  if (onBranch) run(primary, 'checkout', '-q', '-b', 'claude/row');
  return { base, origin, primary, tip: run(origin, 'rev-parse', 'HEAD') };
}

const backups = (primary) => run(primary, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/backup/');

test('behind: a main no checkout holds is moved to origin/main at startup, with no backup', () => {
  const { base, primary, tip } = clone({ onBranch: true });
  try {
    const was = run(primary, 'rev-parse', 'main');
    for (const source of ['resume', 'compact', undefined]) assert.equal(realignStaleMain(primary, { source }), '', 'only a fresh startup acts');
    assert.equal(run(primary, 'rev-parse', 'main'), was);
    const line = realignStaleMain(primary, { source: 'startup' });
    assert.equal(run(primary, 'rev-parse', 'main'), tip);
    assert.equal(run(primary, 'symbolic-ref', '--short', 'HEAD'), 'claude/row', 'the checkout itself is untouched');
    assert.equal(line, `Main: local main was behind origin/main at ${was.slice(0, 8)} and was moved to ${tip.slice(0, 8)}.`);
    assert.equal(backups(primary), '', 'nothing to save: every commit is in origin/main');
    assert.equal(realignStaleMain(primary, { source: 'startup' }), '', 'idempotent');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('behind: a clean checkout holding main is brought to origin/main at startup', () => {
  const { base, primary, tip } = clone();
  try {
    const line = realignStaleMain(primary, { source: 'startup' });
    assert.equal(run(primary, 'rev-parse', 'HEAD'), tip);
    assert.equal(run(primary, 'symbolic-ref', '--short', 'HEAD'), 'main');
    assert.equal(run(primary, 'status', '--porcelain'), '');
    assert.match(line, /^Main: local main was behind origin\/main at \w{8} and was moved to \w{8}\.$/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('unrelated history in the clean primary checkout (the #2324 case): saved under refs/backup, then moved', () => {
  const { base, primary, tip } = clone();
  try {
    // The primary checkout sits on main, and main shares no history with origin/main.
    run(primary, 'checkout', '-q', '--orphan', 'old');
    writeFileSync(join(primary, 'package-lock.json'), '{"v":0}\n');
    run(primary, 'add', '.');
    run(primary, 'commit', '-q', '-m', 'old root');
    run(primary, 'branch', '-f', 'main', 'old');
    run(primary, 'checkout', '-q', 'main');
    run(primary, 'branch', '-D', 'old');
    const old = run(primary, 'rev-parse', 'main');
    run(primary, 'fetch', '-q', 'origin');

    const line = realignStaleMain(primary, { source: 'startup' });
    const day = new Date().toISOString().slice(0, 10);
    const backup = `refs/backup/stale-main-${day}-${old.slice(0, 8)}`;
    assert.equal(backups(primary), `${backup} ${old}`, 'the old tip is kept');
    assert.equal(run(primary, 'rev-parse', 'HEAD'), tip, 'main and the checkout are at origin/main');
    assert.equal(run(primary, 'symbolic-ref', '--short', 'HEAD'), 'main');
    assert.equal(run(primary, 'status', '--porcelain'), '');
    assert.equal(
      line,
      `Main: local main at ${old.slice(0, 8)} shared no history with origin/main, so it was saved as ${backup} and moved to ${tip.slice(0, 8)}. package-lock.json changed: run npm ci before building.`,
    );
    assert.equal(realignStaleMain(primary, { source: 'startup' }), '', 'idempotent');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('unrelated history on a main no checkout holds is saved and moved', () => {
  const { base, primary, tip } = clone({ onBranch: true });
  try {
    const tree = run(primary, 'rev-parse', 'main^{tree}');
    const old = run(primary, 'commit-tree', tree, '-m', 'unrelated root');
    run(primary, 'update-ref', 'refs/heads/main', old);
    const line = realignStaleMain(primary, { source: 'startup' });
    assert.equal(run(primary, 'rev-parse', 'main'), tip);
    assert.match(backups(primary), new RegExp(`stale-main-\\d{4}-\\d\\d-\\d\\d-${old.slice(0, 8)} ${old}$`));
    assert.match(line, /shared no history with origin\/main, so it was saved as refs\/backup\//);
    assert.doesNotMatch(line, /npm ci/, 'no checkout moved, so no install is stale');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('ahead, or diverged with shared history: local-only work is never moved, one warning', () => {
  const { base, primary } = clone();
  try {
    // Ahead: a commit on top of what origin/main has.
    writeFileSync(join(primary, 'mine.txt'), 'local work\n');
    run(primary, 'add', '.');
    run(primary, 'commit', '-q', '-m', 'local only');
    run(primary, 'fetch', '-q', 'origin');
    run(primary, 'reset', '-q', '--hard', 'origin/main');
    writeFileSync(join(primary, 'mine.txt'), 'local work\n');
    run(primary, 'add', '.');
    run(primary, 'commit', '-q', '-m', 'local only, ahead');
    const ahead = run(primary, 'rev-parse', 'main');
    assert.equal(
      realignStaleMain(primary, { source: 'startup' }),
      `Main: local main at ${ahead.slice(0, 8)} holds commits origin/main does not, so it was left as it is. Move that work to a branch; compare against origin/main, not main.`,
    );
    assert.equal(run(primary, 'rev-parse', 'main'), ahead);

    // Diverged: the same local commit, on main's older base.
    run(primary, 'reset', '-q', '--hard', 'HEAD~2');
    writeFileSync(join(primary, 'mine.txt'), 'local work\n');
    run(primary, 'add', '.');
    run(primary, 'commit', '-q', '-m', 'local only, diverged');
    const diverged = run(primary, 'rev-parse', 'main');
    assert.match(realignStaleMain(primary, { source: 'startup' }), /holds commits origin\/main does not, so it was left as it is/);
    assert.equal(run(primary, 'rev-parse', 'main'), diverged);
    assert.equal(backups(primary), '');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('a dirty checkout holding main is never touched, and neither is a held main on resume', () => {
  const { base, primary } = clone();
  try {
    const was = run(primary, 'rev-parse', 'main');
    writeFileSync(join(primary, 'package-lock.json'), '{"v":"edited"}\n');
    assert.equal(
      realignStaleMain(primary, { source: 'startup' }),
      `Main: local main at ${was.slice(0, 8)} is behind origin/main, but the primary checkout (${primary}) has uncommitted changes, so it was left as it is. Compare against origin/main, not main.`,
    );
    assert.equal(run(primary, 'rev-parse', 'main'), was);
    assert.equal(run(primary, 'status', '--porcelain'), 'M package-lock.json');

    // Clean again, but a resumed or compacted session is mid-work: its tree is not moved under it.
    run(primary, 'checkout', '-q', '--', 'package-lock.json');
    for (const source of ['resume', 'compact']) {
      assert.equal(realignStaleMain(primary, { source }), '');
      assert.equal(run(primary, 'rev-parse', 'main'), was);
    }
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('a main held by a linked worktree, or with a merge in progress in the primary, is left alone', () => {
  const { base, primary } = clone({ onBranch: true });
  try {
    const was = run(primary, 'rev-parse', 'main');
    const linked = join(base, 'linked');
    run(primary, 'worktree', 'add', '-q', linked, 'main');
    assert.match(realignStaleMain(primary, { source: 'startup' }), /the checkout holding it \(.*linked\) is not the primary checkout, so it was left as it is/);
    assert.equal(run(linked, 'rev-parse', 'HEAD'), was);
    run(primary, 'worktree', 'remove', '--force', linked);

    run(primary, 'checkout', '-q', 'main');
    const gitDir = run(primary, 'rev-parse', '--absolute-git-dir');
    writeFileSync(join(gitDir, 'MERGE_HEAD'), `${was}\n`);
    assert.match(realignStaleMain(primary, { source: 'startup' }), /has MERGE_HEAD in progress, so it was left as it is/);
    assert.equal(run(primary, 'rev-parse', 'HEAD'), was);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('a detached primary at the old main is told its lockfile will change once it is reattached', () => {
  const { base, origin, primary } = clone();
  try {
    writeFileSync(join(origin, 'package-lock.json'), '{"v":2}\n');
    run(origin, 'commit', '-q', '-am', 'three');
    run(primary, 'checkout', '-q', '--detach');
    assert.match(realignStaleMain(primary, { source: 'startup' }), /was moved to \w{8}\. package-lock\.json changed: run npm ci before building\.$/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('a clean primary detached at an unrelated main ends on main at origin/main after the reattach', () => {
  // The session-start order: realign, then reattach. The detached tip is reachable only from the
  // backup ref once main moves, so the reattach alone would refuse it as unique work.
  const { base, primary, tip } = clone();
  try {
    run(primary, 'checkout', '-q', '--orphan', 'old');
    writeFileSync(join(primary, 'package-lock.json'), '{"v":0}\n');
    run(primary, 'add', '.');
    run(primary, 'commit', '-q', '-m', 'old root');
    run(primary, 'branch', '-f', 'main', 'old');
    run(primary, 'checkout', '-q', '--detach', 'main');
    run(primary, 'branch', '-D', 'old');
    const old = run(primary, 'rev-parse', 'main');

    const line = realignStaleMain(primary, { source: 'startup' });
    assert.match(line, /shared no history with origin\/main, so it was saved as refs\/backup\/.* package-lock\.json changed: run npm ci before building\.$/);
    reattachMainIfSafe(primary);
    assert.equal(run(primary, 'symbolic-ref', '--short', 'HEAD'), 'main');
    assert.equal(run(primary, 'rev-parse', 'HEAD'), tip);
    assert.match(backups(primary), new RegExp(`${old}$`));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('already current: silent, even when origin cannot be reached', () => {
  const { base, primary } = clone();
  try {
    run(primary, 'pull', '-q', '--ff-only');
    run(primary, 'remote', 'set-url', 'origin', join(base, 'nowhere'));
    assert.equal(realignStaleMain(primary, { source: 'startup' }), '');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('a git failure moves nothing and never throws', () => {
  const { base, primary } = clone({ onBranch: true });
  try {
    run(primary, 'remote', 'set-url', 'origin', join(base, 'nowhere'));
    // A main origin/main on disk does not contain needs a fetch, and the fetch fails.
    const tree = run(primary, 'rev-parse', 'main^{tree}');
    const old = run(primary, 'commit-tree', tree, '-m', 'unrelated root');
    run(primary, 'update-ref', 'refs/heads/main', old);
    assert.equal(realignStaleMain(primary, { source: 'startup' }), 'Main: could not fetch origin/main, so local main was left as it is. Compare against origin/main, not main.');
    assert.equal(run(primary, 'rev-parse', 'main'), old);
    assert.match(realignStaleMain(primary, { source: 'startup', git: () => { throw new Error('spawn git ENOENT'); } }), /^Main: could not run git/);
    assert.equal(realignStaleMain(join(base, 'not-a-repo'), { source: 'startup' }), '', 'no repository means no main to move');
    assert.equal(backups(primary), '', 'nothing was saved either');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
