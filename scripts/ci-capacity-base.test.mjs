// guards: .github/workflows/ci.yml, scripts/e2e-capacity.mjs
// #2450: ci.yml's two capacity steps price a pull request from HEAD^1, the main its merge ref was
// built on, and a merge group from the queue's base. The pull request's recorded base sha can be
// older than that main, and pricing from it charged jobs and specs main gained since to the pull
// request. The steps' own `--changed` argument is read from ci.yml and resolved in a throwaway
// repository shaped like a stale pull request, so a step that goes back to the plan's base fails.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { growthAssessment, specChanges } from './e2e-capacity.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workflow = readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');

/** A step's text, from its `- name:` line to the next step or job. */
function step(name) {
  const start = workflow.indexOf(`- name: ${name}\n`);
  assert.ok(start >= 0, `ci.yml has the step "${name}"`);
  const rest = workflow.slice(start + 1);
  const end = rest.search(/\n {6}- |\n {2}\S/);
  return end < 0 ? rest : rest.slice(0, end);
}

const STEPS = ['E2E capacity line (estimate)', 'Measure this change against the capacity line'];

/** The base expression a capacity step passes to `--changed`, and what bash makes of it. */
function changedArg(text) {
  const arg = /node scripts\/e2e-capacity\.mjs --changed "([^"]+)"/.exec(text)?.[1];
  assert.ok(arg, 'the step runs e2e-capacity.mjs with --changed');
  return arg;
}
const resolve = (arg, env, cwd) => execFileSync('bash', ['-c', `printf '%s' "${arg}"`], { cwd, encoding: 'utf8', windowsHide: true, env: { PATH: process.env.PATH, ...env } });

test('each capacity step reads the merge group base from the event and never the plan base', () => {
  for (const name of STEPS) {
    const text = step(name);
    assert.match(text, /MERGE_GROUP_BASE: \$\{\{ github\.event\.merge_group\.base_sha \}\}/, `${name}: the merge group base comes from the event`);
    assert.doesNotMatch(text, /outputs\.base/, `${name}: the plan's selection base is not the pricing base`);
    assert.equal(resolve(changedArg(text), { MERGE_GROUP_BASE: 'abc123' }), 'abc123', `${name}: a merge group prices from its base`);
    assert.equal(resolve(changedArg(text), { MERGE_GROUP_BASE: '' }), 'HEAD^1', `${name}: a pull request prices from the tested merge's first parent`);
  }
});

test('on a stale pull request, the steps price only what the pull request changes', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'capacity-base-'));
  try {
    const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } });
    const put = (f, text) => { mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); writeFileSync(path.join(root, f), text); };
    for (const f of ['scripts/growth-ceilings.json', 'scripts/e2e-durations.mjs', 'scripts/configured-shards.mjs']) {
      mkdirSync(path.join(root, 'scripts'), { recursive: true });
      copyFileSync(path.join(ROOT, f), path.join(root, f));
    }
    const ci = (jobs) => `on:\n  pull_request:\njobs:\n${jobs}`;
    put('.github/workflows/ci.yml', ci('  build:\n    name: Build\n    runs-on: ubuntu-latest\n    steps:\n      - run: true\n'));
    put('e2e/old.spec.ts', '// old\n');
    git('init', '-q', '-b', 'main');
    git('add', '-A');
    git('commit', '-qm', 'stale base');
    const stale = git('rev-parse', 'HEAD').trim();
    // Main gains a per-landing job and a spec after the pull request's recorded base.
    put('.github/workflows/ci.yml', ci('  build:\n    name: Build\n    runs-on: ubuntu-latest\n    steps:\n      - run: true\n  later:\n    name: Landed on main\n    runs-on: ubuntu-latest\n    steps:\n      - run: true\n'));
    put('e2e/main-later.spec.ts', '// main\n');
    git('add', '-A');
    git('commit', '-qm', 'main moves on');
    git('checkout', '-q', '-b', 'feature', stale);
    put('e2e/mine.spec.ts', '// the pull request\n');
    git('add', '-A');
    git('commit', '-qm', 'feature');
    // The merge ref GitHub checks out: the branch merged onto current main.
    git('checkout', '-q', '--detach', 'main');
    git('merge', '-q', '--no-ff', '-m', 'merge ref', 'feature');

    for (const name of STEPS) {
      const base = resolve(changedArg(step(name)), { MERGE_GROUP_BASE: '' }, root);
      assert.deepEqual(specChanges(base, root).changed, ['e2e/mine.spec.ts'], `${name}: only the pull request's own spec`);
    }
    const base = resolve(changedArg(step(STEPS[0])), { MERGE_GROUP_BASE: '' }, root);
    const charged = (b) => growthAssessment({ base: b, table: { source: {}, minutes: {}, overhead: {} }, today: '2026-12-09', root }).markdown;
    assert.doesNotMatch(charged(base), /Landed on main|main-later/, 'main\'s own later job and spec are not charged to the pull request');
    assert.match(charged(stale), /Landed on main/, 'the stale base would have charged main\'s job to it');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
