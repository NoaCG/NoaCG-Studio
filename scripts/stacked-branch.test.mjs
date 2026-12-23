import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { parseHeads, stackedRefusal, unacceptedParents, unlandedParents } from './stacked-branch.mjs';

/** A real repository: main, parent (one commit on main), child (one on parent), sibling on main. */
function repo(t) {
  const root = mkdtempSync(join(tmpdir(), 'noacg-stacked-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
  const commit = (message) => git('commit', '-q', '--allow-empty', '-m', message);
  git('init', '-q', '-b', 'main');
  commit('base');
  git('switch', '-q', '-c', 'parent');
  commit('parent work');
  git('switch', '-q', '-c', 'child');
  commit('child work');
  git('switch', '-q', '-c', 'sibling', 'main');
  commit('sibling work');
  const parents = (branch) => {
    const tip = git('rev-parse', branch);
    return unlandedParents({ branch, tip, own: git('rev-list', `main..${tip}`).split('\n'), refs: parseHeads(git('show-ref', '--heads')) });
  };
  return { git, commit, parents };
}

test('a branch cut from an unlanded branch names it; the parent and an unrelated branch do not', (t) => {
  const { parents } = repo(t);
  assert.deepEqual(parents('child'), ['parent']);
  assert.deepEqual(parents('parent'), []);
  assert.deepEqual(parents('sibling'), []);
});

test('once the parent has landed, or main is merged in, nothing is stacked', (t) => {
  const { git, commit, parents } = repo(t);
  git('switch', '-q', 'sibling');
  git('switch', '-q', 'main');
  git('merge', '-q', '--no-ff', '-m', 'land parent', 'parent');
  commit('later');
  assert.deepEqual(parents('child'), []);
  git('switch', '-q', 'sibling');
  git('merge', '-q', '--no-edit', 'main');
  assert.deepEqual(parents('sibling'), []);
});

test('a second name for the same commit and a recovery checkpoint are not parents', (t) => {
  const { git, parents } = repo(t);
  git('branch', 'renamed', 'child');
  git('branch', 'claude/noacg-recovery/x', 'parent');
  assert.deepEqual(parents('child'), ['parent']);
});

test('only the named parents are accepted, and the refusal says what to do', () => {
  assert.deepEqual(unacceptedParents(['a', 'b'], ' a , c'), ['b']);
  assert.deepEqual(unacceptedParents(['a'], ''), ['a']);
  const said = stackedRefusal('child', ['parent'], '--lands-too parent');
  assert.match(said, /child contains parent/);
  assert.match(said, /rebase this one onto origin\/main/);
  assert.match(said, /--lands-too parent/);
});
