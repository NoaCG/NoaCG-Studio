// guards: scripts/check-e2e-protection.mjs, scripts/e2e-affected.mjs, scripts/alarm-owner.mjs, scripts/growth-ceilings.json, .github/workflows/ci.yml
// The regression for #1911, end to end and black-box: removing one case from a looped test fails
// the test-removal check. It imports nothing from the checker and drives its command line in a
// throwaway git repository with a real Playwright listing, exactly as ci.yml runs it, so the same
// file run against the old line-counting checker fails (that checker exits 0 here). The cf10
// evidence (docs/work-specs/cicd-followup/evidence/phase-cf10.md) records that run and the mutations.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { importClosure } from './e2e-affected.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TODAY = '2026-11-04';

test('removing one looped case fails the check, and a current entry lets it through', { timeout: 120_000 }, (t) => {
  const repo = mkdtempSync(path.join(os.tmpdir(), 'e2e-protection-fixture-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const env = { ...process.env, CI: '', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' };
  const git = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8', env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const commit = (msg) => git('commit', '-qam', msg);
  const check = (from, today = TODAY) => spawnSync(process.execPath, ['scripts/check-e2e-protection.mjs', '--changed', from, '--today', today], { cwd: repo, encoding: 'utf8', env, windowsHide: true });
  mkdirSync(path.join(repo, 'scripts'));
  // The planner reads the configured specs' headers when it loads, as it does in the repository.
  mkdirSync(path.join(repo, 'e2e', 'configured'), { recursive: true });
  mkdirSync(path.join(repo, 'docs', 'work-specs', 'fixture'), { recursive: true });
  // The checker, and the selection planner whose import walk it borrows for changes outside e2e/.
  const planner = [...importClosure('scripts/e2e-affected.mjs', (f) => { try { return readFileSync(path.join(ROOT, f), 'utf8'); } catch { return null; } })];
  for (const f of ['scripts/check-e2e-protection.mjs', 'scripts/alarm-owner.mjs', 'scripts/measured.mjs', 'scripts/measured-receipt.mjs', 'scripts/growth-ceilings.json', 'scripts/job-tiers.json', ...planner]) copyFileSync(path.join(ROOT, f), path.join(repo, f));
  symlinkSync(path.join(ROOT, 'node_modules'), path.join(repo, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  writeFileSync(path.join(repo, '.gitignore'), 'node_modules\n');
  copyFileSync(path.join(ROOT, 'scripts/growth-note.mjs'), path.join(repo, 'scripts/growth-note.mjs')); // the checker's warnings
  writeFileSync(path.join(repo, 'playwright.config.ts'), "import { defineConfig } from '@playwright/test';\nexport default defineConfig({ testDir: './e2e' });\n");
  // Long enough that git sees a move with an edit as a rename, as it does for a real spec.
  const body = Array.from({ length: 30 }, (_, i) => `test('plain ${i}', () => { expect(${i}).toBe(${i}); });`).join('\n');
  const spec = (cases) => `import { test, expect } from '@playwright/test';\n\n${body}\n\nfor (const name of ${JSON.stringify(cases)}) test(\`case \${name}\`, () => { expect(name).toBeTruthy(); });\n`;
  writeFileSync(path.join(repo, 'e2e', 'loop.spec.ts'), spec(['a', 'b', 'c']));
  writeFileSync(path.join(repo, 'docs', 'work-specs', 'fixture', 'spec.md'), '# Fixture\n');
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD').trim();
  // One looped case goes. No line that begins `test(` changes, so a line count sees nothing.
  writeFileSync(path.join(repo, 'e2e', 'loop.spec.ts'), spec(['a', 'b']));
  commit('drop one looped case');

  const refused = check(base);
  assert.equal(refused.status, 1, `the check must fail when a looped case is removed:\n${refused.stdout}${refused.stderr}`);
  assert.match(refused.stdout, /e2e\/loop\.spec\.ts: 1 test\(s\) fewer than before \(33 -> 32, counted by playwright --list\)/);

  writeFileSync(path.join(repo, 'docs', 'work-specs', 'fixture', 'spec.md'), '# Fixture\n\n## Test maintenance\n\n- e2e/loop.spec.ts: case c is covered by scripts/x.test.mjs; receipt evidence/x.md, owner miwco, expires 2026-11-10\n');
  commit('entry');
  const allowed = check(base);
  assert.equal(allowed.status, 0, `a current entry covers it:\n${allowed.stdout}${allowed.stderr}`);
  assert.match(allowed.stdout, /owner miwco, expires 2026-11-10\) covers it/);

  const lapsed = check(base, '2026-11-11');
  assert.equal(lapsed.status, 1, 'the same entry fails once it has expired');
  assert.match(lapsed.stdout, /does not count: it expired on 2026-11-10\./);

  // A spec renamed inside e2e/ is compared with its old self: moving the file and dropping a case
  // still counts, and a pure move removes nothing.
  const head = git('rev-parse', 'HEAD').trim();
  git('mv', 'e2e/loop.spec.ts', 'e2e/moved.spec.ts');
  commit('move');
  assert.equal(check(head).status, 0, 'a pure move removes nothing');
  writeFileSync(path.join(repo, 'e2e', 'moved.spec.ts'), spec(['a']));
  commit('move and drop a case');
  const moved = check(head);
  assert.equal(moved.status, 1, `a move that drops a case is refused:\n${moved.stdout}`);
  assert.match(moved.stdout, /e2e\/moved\.spec\.ts: 1 test\(s\) fewer than before \(32 -> 31, counted by playwright --list\)/);

  // A spec Playwright cannot load is never read as unchanged.
  const loaded = git('rev-parse', 'HEAD').trim();
  writeFileSync(path.join(repo, 'e2e', 'moved.spec.ts'), `throw new Error('broken at load');\n${spec(['a', 'b', 'c'])}`);
  commit('break it');
  const broken = check(loaded);
  assert.equal(broken.status, 1, `an unlistable spec fails the check:\n${broken.stdout}`);
  assert.match(broken.stdout, /cannot check the change against .*broken at load/);

  // Loop data in an e2e helper: the spec is untouched, one case goes from the helper.
  writeFileSync(path.join(repo, 'e2e', 'moved.spec.ts'), `import { CASES } from './_cases';\n${spec(['a'])}\nfor (const c of CASES) test(\`helper \${c}\`, () => {});\n`);
  writeFileSync(path.join(repo, 'e2e', '_cases.ts'), "export const CASES = ['x', 'y', 'z'];\n");
  git('add', '-A');
  commit('cases in a helper');
  const helperBase = git('rev-parse', 'HEAD').trim();
  writeFileSync(path.join(repo, 'e2e', '_cases.ts'), "export const CASES = ['x', 'y'];\n");
  commit('drop a helper case');
  const helper = check(helperBase);
  assert.equal(helper.status, 1, `a case removed from helper data is refused:\n${helper.stdout}`);
  assert.match(helper.stdout, /every spec is counted/);
  assert.match(helper.stdout, /e2e\/moved\.spec\.ts: 1 test\(s\) fewer than before \(34 -> 33, counted by playwright --list\)/);

  // Loop data a spec imports from src/ (#2150): the spec and e2e/ are untouched, one case goes from
  // a product module the spec reaches through another, and only the specs that import it are counted.
  mkdirSync(path.join(repo, 'src'));
  writeFileSync(path.join(repo, 'src', 'cases.ts'), "export const PRODUCT_CASES = ['p', 'q', 'r'];\n");
  writeFileSync(path.join(repo, 'src', 'data.ts'), "export { PRODUCT_CASES } from './cases';\n");
  writeFileSync(path.join(repo, 'src', 'unused.ts'), "export const UNUSED = ['u'];\n");
  writeFileSync(path.join(repo, 'e2e', 'product.spec.ts'), "import { test } from '@playwright/test';\nimport { PRODUCT_CASES } from '../src/data';\nfor (const c of PRODUCT_CASES) test(`product ${c}`, () => {});\n");
  git('add', '-A');
  commit('cases in a product module');
  const productBase = git('rev-parse', 'HEAD').trim();
  writeFileSync(path.join(repo, 'src', 'unused.ts'), 'export const UNUSED = [];\n');
  commit('a product change no spec imports');
  const unused = check(productBase);
  assert.equal(unused.status, 0, `a product file no spec imports removes nothing:\n${unused.stdout}${unused.stderr}`);
  assert.doesNotMatch(unused.stdout, /counted|playwright --list\)/, 'and counts no spec, so Playwright never runs');
  writeFileSync(path.join(repo, 'src', 'cases.ts'), "export const PRODUCT_CASES = ['p', 'q'];\n");
  commit('drop a product case');
  const product = check(productBase);
  assert.equal(product.status, 1, `a case removed from product data a spec loops over is refused:\n${product.stdout}${product.stderr}`);
  assert.match(product.stdout, /1 unchanged spec\(s\) import a file the change touches outside e2e\/, so they are counted too: e2e\/product\.spec\.ts\./);
  assert.match(product.stdout, /e2e\/product\.spec\.ts: 1 test\(s\) fewer than before \(3 -> 2, counted by playwright --list\)/);
  assert.doesNotMatch(product.stdout, /moved\.spec\.ts/, 'a spec that does not import the module is not counted');

  // A move into another suite takes the file out of this gate, whatever the count says.
  writeFileSync(path.join(repo, 'playwright.live.config.ts'), "import { defineConfig } from '@playwright/test';\nexport default defineConfig({ testDir: './e2e/configured' });\n");
  git('add', '-A');
  commit('live config');
  const liveBase = git('rev-parse', 'HEAD').trim();
  git('mv', 'e2e/moved.spec.ts', 'e2e/configured/moved.spec.ts');
  writeFileSync(path.join(repo, 'e2e', 'configured', 'moved.spec.ts'), `${spec(['a'])}\nfor (const c of ['x', 'y']) test(\`helper \${c}\`, () => {});\n`);
  commit('move to the configured suite');
  const suite = check(liveBase);
  assert.equal(suite.status, 1, `a move into another suite is refused:\n${suite.stdout}`);
  assert.match(suite.stdout, /the spec moves from e2e\/moved\.spec\.ts under playwright\.config\.ts to playwright\.live\.config\.ts, a different suite/);

  // The owner is read at the merge base: a change that renames the owner and writes an entry
  // under the new name in one go is still refused.
  const ownerBase = git('rev-parse', 'HEAD').trim();
  const ceilings = path.join(repo, 'scripts', 'growth-ceilings.json');
  writeFileSync(ceilings, readFileSync(ceilings, 'utf8').replace('"ownerLogin": "miwco"', '"ownerLogin": "claude"'));
  writeFileSync(path.join(repo, 'e2e', 'configured', 'moved.spec.ts'), `${spec(['a'])}\nfor (const c of ['x']) test(\`helper \${c}\`, () => {});\n`);
  writeFileSync(path.join(repo, 'docs', 'work-specs', 'fixture', 'spec.md'), '# Fixture\n\n## Test maintenance\n\n- e2e/configured/moved.spec.ts: case y is covered elsewhere, owner claude, expires 2026-11-10\n');
  commit('rename the owner and use it');
  const renamedOwner = check(ownerBase);
  assert.equal(renamedOwner.status, 1, `an owner renamed in the same change does not count:\n${renamedOwner.stdout}`);
  assert.match(renamedOwner.stdout, /its owner "claude" is not the accountable owner \(miwco/);

  // A listing of a few hundred kilobytes is read whole. Through a pipe it arrived cut off when
  // Playwright exited (two runs of three at 3,000 cases), and the check failed on a missing Total.
  const titles = Array.from({ length: 6000 }, (_, i) => `case number ${i} with a long descriptive title so the listing grows`);
  writeFileSync(path.join(repo, 'e2e', '_many.ts'), `export const MANY = ${JSON.stringify(titles)};\n`);
  writeFileSync(path.join(repo, 'e2e', 'many.spec.ts'), "import { test } from '@playwright/test';\nimport { MANY } from './_many';\nfor (const t of MANY) test(t, () => {});\n");
  git('add', '-A');
  commit('a large looped spec');
  const manyBase = git('rev-parse', 'HEAD').trim();
  writeFileSync(path.join(repo, 'e2e', '_many.ts'), `// touched\nexport const MANY = ${JSON.stringify(titles)};\n`);
  commit('touch the helper');
  const many = check(manyBase);
  assert.equal(many.status, 0, `a large listing with nothing removed passes:\n${many.stdout}`);
  assert.match(many.stdout, /every spec is counted/);

  // ci.yml's step on a pull request, run as written. The PR's recorded base can be older than the
  // main GitHub merged it onto; diffing from it would charge main's own removals to the PR. Main
  // here drops a looped case after the PR's base, the PR changes no spec, and the merge ref (the
  // PR merged onto that main) must pass, while a diff from the stale base would refuse it.
  writeFileSync(ceilings, readFileSync(ceilings, 'utf8').replace('"ownerLogin": "claude"', '"ownerLogin": "miwco"'));
  commit('the owner back');
  const staleBase = git('rev-parse', 'HEAD').trim();
  writeFileSync(path.join(repo, 'e2e', 'configured', 'moved.spec.ts'), `${spec(['a'])}\n`);
  commit('main drops a looped case');
  git('checkout', '-q', '-b', 'feature', staleBase);
  writeFileSync(path.join(repo, 'docs', 'work-specs', 'fixture', 'notes.md'), 'a change that touches no spec\n');
  git('add', '-A');
  commit('feature');
  git('checkout', '-q', '--detach', 'main');
  git('merge', '-q', '--no-ff', '-m', 'merge ref', 'feature');
  const workflow = readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  const step = /- name: E2E protection check\n[\s\S]*?\n {8}run: (.+)\n/.exec(workflow)?.[1];
  assert.ok(step, 'ci.yml has an E2E protection check step');
  const prRun = spawnSync('bash', ['-c', step], { cwd: repo, encoding: 'utf8', windowsHide: true, env: { ...env, PR_BASE: staleBase, MERGE_GROUP_BASE: '' } });
  assert.equal(prRun.status, 0, `ci.yml's step must judge only the pull request's own change:\n${prRun.stdout}${prRun.stderr}`);
  assert.equal(check(staleBase).status, 1, 'the same merge ref diffed from the stale base is refused for main\'s removal');
  git('checkout', '-q', 'main');

  // A base the check cannot diff fails the check instead of passing it.
  const missing = check('1234567890abcdef1234567890abcdef12345678');
  assert.equal(missing.status, 1, `an undiffable base fails:\n${missing.stdout}`);
  assert.match(missing.stdout, /cannot check the change against 1234567890abcdef/);
  assert.match(git('worktree', 'list'), /^[^\n]*\n?$/, 'each base worktree is removed afterwards');
});
