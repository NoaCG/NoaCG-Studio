// gate: build
// guards: .github/workflows/ci.yml, .github/workflows/toolkit-distribution.yml
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

const workflow = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const body = workflow.match(/ {6}- name: Does this change touch the toolkit distribution\?\n[\s\S]*? {8}run: \|\n((?: {10}[^\n]*\n|\n)*)/)?.[1];
assert.ok(body, 'the toolkit selector must be present in the plan job');
const script = body.replace(/^ {10}/gm, '');
const bash = process.platform === 'win32' ? join(process.env.ProgramFiles || 'C:/Program Files', 'Git/bin/bash.exe') : 'bash';

const fixture = mkdtempSync(join(tmpdir(), 'ci-toolkit-distribution-'));
const repo = join(fixture, 'repo');
const output = join(fixture, 'output');
mkdirSync(repo);
test.after(() => rmSync(fixture, { recursive: true, force: true }));

function git(...args) {
  const run = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo, encoding: 'utf8', windowsHide: true });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout.trim();
}

function commit(path, content) {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), content);
  git('add', '--', path);
  git('commit', '-qm', path);
  return git('rev-parse', 'HEAD');
}

function decide(EVENT, env = {}) {
  writeFileSync(output, '');
  const run = spawnSync(bash, ['--noprofile', '--norc', '-s'], {
    cwd: repo, input: script, encoding: 'utf8', timeout: 10_000, windowsHide: true,
    env: { ...process.env, EVENT, MERGE_GROUP_BASE: '', DISPATCH_BASE: '', ...env, GITHUB_OUTPUT: output },
  });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  return readFileSync(output, 'utf8').trim();
}

test.before(() => {
  git('init', '-q', '--initial-branch=main');
  commit('README.md', 'fixture root');
});

test('PR selection diffs its actual merge base and a merge group diffs its entire group', () => {
  const originalBase = git('rev-parse', 'HEAD');
  git('switch', '-qc', 'feature');
  commit('docs/b.md', 'b');
  git('switch', 'main');
  const mergeBase = commit('cli/plugin/README.md', 'advanced main only');
  git('merge', '--no-ff', '-qm', 'test merge', 'feature');
  assert.equal(decide('pull_request'), 'run=false', 'main-only changes are outside the PR diff');
  assert.equal(decide('merge_group', { MERGE_GROUP_BASE: originalBase }), 'run=true', 'the group includes the toolkit change');
  assert.equal(decide('merge_group', { MERGE_GROUP_BASE: mergeBase }), 'run=false', 'an unrelated group skips the job');

  git('switch', 'feature');
  commit('cli/plugin-mcp/README.md', 'feature toolkit change');
  commit('docs/b.md', 'last feature commit touches only docs');
  git('switch', 'main');
  git('merge', '--no-ff', '-qm', 'new test merge', 'feature');
  assert.equal(decide('pull_request'), 'run=true', 'consider more than the last branch commit');
  assert.equal(decide('merge_group', { MERGE_GROUP_BASE: mergeBase }), 'run=true');
  assert.equal(decide('push'), 'run=false', 'pre-landing coverage already ran');
});

test('retains the old trigger paths and covers the workflow and npm entry point', () => {
  for (const path of [
    'cli/skill/nested/README.md', 'cli/plugin/nested/README.md', 'cli/plugin-mcp/nested/README.md',
    'cli/scripts/build-skill.mjs', 'cli/scripts/toolkit-distribution.mjs', 'cli/scripts/plugin-skill.mjs',
    'cli/scripts/publish-toolkit-distribution.mjs', 'cli/package.json', 'cli/package-lock.json',
    'cli/LICENSE', 'cli/NOTICE', '.claude-plugin/marketplace.json', '.github/workflows/toolkit-distribution.yml',
    '.github/workflows/ci.yml', 'package.json',
  ]) {
    const base = git('rev-parse', 'HEAD');
    commit(path, `fixture for ${path}`);
    assert.equal(decide('workflow_dispatch', { DISPATCH_BASE: base }), 'run=true', path);
  }
  assert.equal(decide('workflow_dispatch'), 'run=true', 'a dispatch with no diff base');
  assert.equal(decide('merge_group', { MERGE_GROUP_BASE: 'deadbeef'.repeat(5) }), 'run=true', 'a base not in the clone');
});
