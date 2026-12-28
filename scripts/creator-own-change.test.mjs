// gate: build
// guards: .github/workflows/creator.yml, .github/workflows/release-creator.yml, scripts/creator-own-change.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { pathsOf, untouched } from './creator-own-change.mjs';

const read = (name) => readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const files = ['creator.yml', 'release-creator.yml'];

test('every path of both lists is read', () => {
  for (const name of files) {
    const push = read(name).match(/^ {4}paths:\n((?: {6}.*\n|\s*\n)+)/m)[1];
    const listed = push.split('\n').filter((line) => /^\s*- /.test(line)).length;
    assert.ok(listed > 5, name);
    assert.equal(pathsOf(read(name)).length, listed, name);
  }
  assert.deepEqual(pathsOf("on:\n  push:\n    paths:\n      # why\n      - 'a/**'\n      - '!a/b.md'\n  workflow_dispatch:\n      - 'c'\n"), [':(glob)a/**', ':(exclude,glob)a/b.md']);
});

test("what others landed on main does not count, the branch's own change does", () => {
  const cwd = mkdtempSync(join(tmpdir(), 'creator-own-change-'));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8', windowsHide: true });
  const commit = (path, content) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), content);
    git('add', '--', path);
    git('commit', '-qm', path);
  };
  const ask = () => files.map((name) => untouched(`.github/workflows/${name}`, { cwd, main: 'main' }));
  try {
    git('init', '-q', '--initial-branch=main');
    for (const name of files) commit(`.github/workflows/${name}`, read(name));
    git('switch', '-qc', 'topic');
    commit('docs/a.md', 'own');
    git('switch', '-q', 'main');
    commit('creator/src/theirs.mjs', 'landed by others');
    git('switch', '-q', 'topic');
    git('merge', '-q', '--no-edit', 'main');
    assert.deepEqual(ask(), [true, true], 'main merged in');
    commit('creator/src/own.mjs', 'own');
    commit('docs/b.md', 'a later commit beside it');
    assert.deepEqual(ask(), [false, false], 'an own change in an earlier commit');
    git('switch', '-qc', 'gone', 'main');
    git('rm', '-q', 'creator/src/theirs.mjs');
    git('commit', '-qm', 'gone');
    assert.deepEqual(ask(), [false, false], 'a file taken away');
    assert.equal(untouched('.github/workflows/none.yml', { cwd, main: 'main' }), false, 'no list');
    assert.equal(untouched('.github/workflows/creator.yml', { cwd, main: 'nowhere' }), false, 'no main');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('no answer runs everything, and the release button is never held back', () => {
  for (const name of files) {
    const workflow = read(name);
    // Only the exact answer skips: a failed or skipped step leaves it empty.
    assert.doesNotMatch(workflow, /needs[.\w-]+outputs\.untouched (?!!= 'true')/);
    assert.match(workflow, new RegExp(`- id: own\\n(?: {8}if: .*\\n)? {8}continue-on-error: true\\n {8}run: node scripts/creator-own-change\\.mjs \\.github/workflows/${name}\\n`));
  }
  const release = read('release-creator.yml');
  assert.match(release, /- id: own\n {8}if: \$\{\{ github\.event_name == 'push' \}\}\n/);
  for (const job of ['build', 'elsewhere']) assert.match(release, new RegExp(`\\n  ${job}:\\n.*\\n    needs: own-change\\n    if: \\$\\{\\{ needs\\.own-change\\.outputs\\.untouched != 'true' \\}\\}\\n`));
});
