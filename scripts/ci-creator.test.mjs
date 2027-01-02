// gate: build
// guards: .github/workflows/ci.yml, .github/workflows/creator.yml
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

const creator = readFileSync(new URL('../.github/workflows/creator.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const workflow = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const body = workflow.match(/ {6}- name: Does this change touch Creator\?\n[\s\S]*? {8}run: \|\n((?: {10}[^\n]*\n|\n)*)/)?.[1];
assert.ok(body, 'the Creator selector must be present in the plan job');
const script = body.replace(/^ {10}/gm, '');
const bash = process.platform === 'win32' ? join(process.env.ProgramFiles || 'C:/Program Files', 'Git/bin/bash.exe') : 'bash';

const fixture = mkdtempSync(join(tmpdir(), 'ci-creator-'));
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

test('nothing runs while the repository has no creator folder', () => {
  const base = git('rev-parse', 'HEAD');
  commit('cli/src/index.ts', 'before Creator');
  assert.equal(decide('workflow_dispatch', { DISPATCH_BASE: base }), 'run=false');
  assert.equal(decide('workflow_dispatch'), 'run=false');
  assert.equal(decide('merge_group', { MERGE_GROUP_BASE: base }), 'run=false');
});

test('the change that brings Creator runs its test, and so does each path that can reach it', () => {
  const before = git('rev-parse', 'HEAD');
  commit('creator/package.json', '{}');
  assert.equal(decide('merge_group', { MERGE_GROUP_BASE: before }), 'run=true');
  const noList = git('rev-parse', 'HEAD');
  commit('docs/w.md', 'no list yet');
  assert.equal(decide('merge_group', { MERGE_GROUP_BASE: noList }), 'run=true', 'without a list every change counts');
  commit('.github/workflows/creator.yml', creator);
  for (const path of [
    'creator/src/session.mjs', 'creator/package-lock.json',
    'cli/src/index.ts', 'cli/src/preview/server.ts', 'cli/package.json', 'cli/package-lock.json',
    'api/_lib/me/deliveries.ts', 'src/control/sheetSource.ts', 'src/model/csv.ts', 'src/templates/packs.ts', 'src/templates/types/registry.ts',
    'src/blocks/behaviourData.ts', 'src/assets/assetUtils.ts', 'src/assets/paletteExtract.ts',
  ]) {
    const base = git('rev-parse', 'HEAD');
    commit(path, `fixture for ${path}`);
    assert.equal(decide('workflow_dispatch', { DISPATCH_BASE: base }), 'run=true', path);
  }
  for (const path of ['docs/x.md', 'cli/src/playout/bridge.ts', 'src/control/livePath.ts', 'src/model/shows.ts', 'src/components/App.tsx', 'src/templates/lowerThirds/lt01.ts', 'e2e/x.spec.ts']) {
    const base = git('rev-parse', 'HEAD');
    commit(path, `fixture for ${path}`);
    assert.equal(decide('workflow_dispatch', { DISPATCH_BASE: base }), 'run=false', path);
  }
  const listed = git('rev-parse', 'HEAD');
  commit('.github/workflows/creator.yml', `${creator}# another line\n`);
  assert.equal(decide('workflow_dispatch', { DISPATCH_BASE: listed }), 'run=true', 'the list itself');
  assert.equal(decide('workflow_dispatch'), 'run=true', 'a dispatch with no diff base');
  assert.equal(decide('merge_group', { MERGE_GROUP_BASE: 'deadbeef'.repeat(5) }), 'run=true', 'a base not in the clone');
  assert.equal(decide('push'), 'run=false', 'the landing already ran it');
});

test('a pull request diffs its actual merge base and a merge group its entire group', () => {
  const originalBase = git('rev-parse', 'HEAD');
  git('switch', '-qc', 'feature');
  commit('docs/b.md', 'b');
  git('switch', 'main');
  const mergeBase = commit('creator/README.md', 'advanced main only');
  git('merge', '--no-ff', '-qm', 'test merge', 'feature');
  assert.equal(decide('pull_request'), 'run=false', 'main-only changes are outside the PR diff');
  assert.equal(decide('merge_group', { MERGE_GROUP_BASE: originalBase }), 'run=true', 'the group includes the Creator change');
  assert.equal(decide('merge_group', { MERGE_GROUP_BASE: mergeBase }), 'run=false', 'an unrelated group skips the job');
  git('switch', 'feature');
  commit('creator/app/ui/ui.mjs', 'feature change');
  commit('docs/b.md', 'last feature commit touches only docs');
  git('switch', 'main');
  git('merge', '--no-ff', '-qm', 'new test merge', 'feature');
  assert.equal(decide('pull_request'), 'run=true', 'consider more than the last branch commit');
});

test('the run of a push leaves out only what CI runs for an open pull request', () => {
  const ask = creator.match(/ {6}- id: ask\n[\s\S]*? {8}run: \|\n((?: {10}[^\n]*\n)*)/)?.[1];
  assert.ok(ask, 'creator.yml asks whether the branch has a pull request');
  // `gh` stands in as a shell function: it answers for the pull requests and for CI's runs in turn.
  const covered = (pulls, runs) => {
    writeFileSync(output, '');
    const gh = `gh() { case "$*" in *head_sha=abc*) ${runs} ;; *actions*) return 1 ;; *) ${pulls} ;; esac; }; sleep() { :; }`;
    const run = spawnSync(bash, ['--noprofile', '--norc', '-e', '-s'], {
      input: `${gh}\n${ask.replace(/^ {10}/gm, '')}`, encoding: 'utf8', timeout: 10_000, windowsHide: true,
      env: { ...process.env, GITHUB_REPOSITORY: 'NoaCG/NoaCG-Studio', GITHUB_REPOSITORY_OWNER: 'NoaCG', BRANCH: 'topic', GITHUB_SHA: 'abc', GITHUB_OUTPUT: output },
    });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    return readFileSync(output, 'utf8').trim();
  };
  const refused = 'echo "{\\"message\\":1}"; return 1';
  assert.equal(covered('echo 1', 'echo 1'), 'covered=true');
  assert.equal(covered('echo 0', 'echo 1'), 'covered=false', 'no pull request');
  assert.equal(covered('echo 1', 'echo 0'), 'covered=false', 'CI has no run, as for a pull request with a conflict');
  assert.equal(covered(refused, 'echo 1'), 'covered=false', 'no answer runs everything');
  assert.equal(covered('echo 1', refused), 'covered=false', 'nor does an error with a body');
  // The walk that CI leaves out runs either way.
  assert.match(creator, /pull-request\.outputs\.covered == 'true' && '\["macos-latest"\]'/);
});

test('the two parts of each system together run every step of the test', () => {
  const job = creator.slice(creator.indexOf('\n  test:\n'), creator.indexOf('\n  window:\n'));
  const listed = (name) => job.match(new RegExp(`^ {8}${name}: \\[(.*)\\]$`, 'm'))?.[1].split(', ');
  const parts = listed('part');
  assert.deepEqual([listed('os'), parts], [['ubuntu-latest', 'macos-latest', 'windows-latest'], ['rules', 'programs']]);
  const steps = job.slice(job.indexOf('\n    steps:\n')).split(/\n {6}- /).slice(1);
  const runs = (step, part, os) => {
    const condition = step.match(/^ {8}if: \$\{\{ (.*) \}\}$/m)?.[1] ?? 'true';
    // The few forms the job uses; another one stops here instead of passing unread.
    const plain = condition.replaceAll('matrix.part', `'${part}'`).replaceAll('runner.os', `'${os}'`).replaceAll('!cancelled()', 'true').replaceAll(/steps\.(code|again)\.outcome/g, "'failure'");
    assert.match(plain, /^(true|'\w+' [!=]= '\w+')( && '\w+' [!=]= '\w+')*$/, condition);
    return plain.split(' && ').every((term) => term === 'true' || (term.split(' ')[0] === term.split(' ')[2]) === term.includes(' == '));
  };
  const alone = { Linux: ['package-windows.mjs'], macOS: ['page.mjs', 'package-windows.mjs'], Windows: ['page.mjs'] };
  for (const [os, left] of Object.entries(alone)) {
    const nowhere = steps.filter((step) => !parts.some((part) => runs(step, part, os)));
    assert.deepEqual(nowhere.map((step) => /(\S+\.mjs)/.exec(step)?.[1].split('/').at(-1)), left, os);
    const where = (step) => parts.map((part) => runs(steps.find((text) => text.includes(step)), part, os));
    assert.deepEqual(where('run: npm test'), [true, false], os);
    for (const step of ['many-jobs.mjs', 'test:programs', 'programs.mjs opencode', 'claude-program.mjs', 'cut.mjs', 'test:stranger']) assert.deepEqual(where(step), [false, true], `${os}: ${step}`);
  }
});
