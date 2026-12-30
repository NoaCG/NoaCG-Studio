#!/usr/bin/env node
// gate: build
// guards: scripts/deploy-affecting-paths.mjs, scripts/vercel-ignore-build.mjs, .github/workflows/deploy-verify.yml, package.json
//
// The list in deploy-affecting-paths.mjs decides whether production gets rebuilt. A wrong entry
// there does not fail anything: the build is skipped, every gate stays green, and production
// quietly serves an older commit. So the properties that make the list safe are asserted here
// rather than left to review - above all that the deny list is a deny list, and that anything
// unrecognised builds.
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DEPLOY_AFFECTING_SCRIPTS,
  DEPLOYED_BRIDGE_FILES,
  DEPLOYED_VERSIONS,
  VITE_SERVE_ONLY_SCRIPTS,
  NEVER_DEPLOYED_DIRS,
  affectsDeployment,
  anyAffectsDeployment,
  lastAffectingCommit,
  maturedMainCommit,
  changedFiles,
} from './deploy-affecting-paths.mjs';
import { importClosure } from './e2e-affected.mjs';
import { TOOLS } from './changelog.mjs';
import { loadUpdates } from './whats-new.mjs';

test('maturity ignores older side-branch merges while genuine stale production still fails', () => {
  const repo = mkdtempSync(join(tmpdir(), 'noacg-matured-main-'));
  const git = (args, at) => execFileSync('git', args, { cwd: repo, encoding: 'utf8',
    env: { ...process.env, ...(at ? { GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } : {}) }, windowsHide: true }).trim();
  const commit = (message, at) => { git(['add', '-A']); git(['commit', '-qm', message], at); return git(['rev-parse', 'HEAD']); };
  try {
    git(['init', '-q', '-b', 'main']);
    git(['config', 'user.name', 'Drift test']); git(['config', 'user.email', 'drift@example.test']);
    mkdirSync(join(repo, 'src')); mkdirSync(join(repo, 'docs'));
    writeFileSync(join(repo, 'src/app.ts'), 'export const v = 1;\n');
    const oldLive = commit('first production', '2026-10-18T09:00:00Z');
    git(['checkout', '-qb', 'topic']);
    writeFileSync(join(repo, 'docs/note.md'), 'tooling note\n');
    commit('topic work', '2026-10-18T09:30:00Z');
    git(['checkout', '-q', 'main']);
    writeFileSync(join(repo, 'src/app.ts'), 'export const v = 2;\n');
    const deployed = commit('second production', '2026-10-18T10:00:00Z');
    git(['checkout', '-q', 'topic']);
    git(['merge', '-q', '--no-ff', 'main', '-m', 'sync main into topic'], '2026-10-18T10:30:00Z');
    const sideMerge = git(['rev-parse', 'HEAD']);
    git(['checkout', '-q', 'main']);
    git(['merge', '-q', '--no-ff', 'topic', '-m', 'land tooling only'], '2026-10-18T12:30:00Z');
    const cutoff = '2026-10-18T11:00:00Z';
    assert.equal(git(['rev-list', '-1', `--before=${cutoff}`, 'main']), sideMerge, 'reproduce the old workflow selection');
    const matured = maturedMainCommit('main', repo, cutoff);
    assert.equal(matured, deployed, 'only commits that were main tips can mature');
    assert.equal(lastAffectingCommit(matured, repo), deployed, 'the currently deployed bundle is healthy');
    assert.throws(() => git(['merge-base', '--is-ancestor', matured, oldLive]), 'a genuinely older live bundle remains drift');
    assert.equal(lastAffectingCommit(maturedMainCommit('main', repo, '2026-10-18T12:45:00Z'), repo), deployed, 'docs-only landings remain skipped');
    assert.equal(maturedMainCommit('main', repo, '2026-10-18T08:00:00Z'), null);
    const cli = execFileSync(process.execPath, [fileURLToPath(new URL('./deploy-affecting-paths.mjs', import.meta.url)), '--matured-main', 'main', cutoff],
      { cwd: repo, encoding: 'utf8', windowsHide: true }).trim();
    assert.equal(cli, deployed);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('everything the bundle is built from is deploy-affecting', () => {
  for (const file of [
    'src/main.tsx',
    'src/templates/shared/base.ts',
    'api/render/start.ts',
    'public/fonts/inter.woff2',
    'packs/fight-night/template.html',
    'render-worker/bundle.mjs',
    'index.html',
    'app.html',
    'vite.config.ts',
    'tsconfig.json',
    'package.json',
    'package-lock.json',
    'vercel.json',
  ]) {
    assert.equal(affectsDeployment(file), true, `${file} must trigger a build`);
  }
});

test('documentation, contracts, tooling and tests are not', () => {
  for (const file of [
    'docs/DEPLOYMENT.md',
    'docs/GOALS.md',
    'e2e/catalog-baseline.spec.ts',
    'benchmarks/ai-compare/run.mjs',
    'contracts/rules/templates-versus/whatever.md',
    '.agent-workflows/queue-merge.md',
    '.github/workflows/ci.yml',
    '.claude/rules/everywhere.md',
    'supabase/migrations/0052_x.sql',
    'cli/scripts/build-skill.mjs',
    'creator/app/main.mjs',
    'companion-module/src/main.ts',
    'LICENSE',
  ]) {
    assert.equal(affectsDeployment(file), false, `${file} must not trigger a build`);
  }
});

test('markdown never triggers a build, including the contracts inside src/', () => {
  // These are the per-area AGENTS.md/CLAUDE.md files. They sit in the most deploy-affecting
  // directory in the tree and still cannot reach the bundle, and they churn constantly.
  assert.equal(affectsDeployment('src/ai/AGENTS.md'), false);
  assert.equal(affectsDeployment('src/components/CLAUDE.md'), false);
  assert.equal(affectsDeployment('AGENTS.md'), false);
  assert.equal(affectsDeployment('README.md'), false);
  assert.equal(affectsDeployment('src/thing.MD'), false);
});

test('the Bridge files the bundle holds are named, and none of them needs Node', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const read = (file) => {
    const at = join(root, file);
    return statSync(at, { throwIfNoEntry: false })?.isFile() ? readFileSync(at, 'utf8') : null;
  };
  const sources = execFileSync('git', ['ls-files', '-co', '--exclude-standard', 'src/**/*.ts', 'src/**/*.tsx', 'src/*.ts', 'src/*.tsx'], { cwd: root, encoding: 'utf8', windowsHide: true }).split('\n').filter(Boolean);
  const importers = sources.filter((file) => /from '[^']*\/cli\/src\//.test(read(file) ?? ''));
  assert.deepEqual(importers, ['Caspar', 'Obs', 'Ograf', 'Studio', 'Vmix'].map((name) => `src/control/pretend${name}.ts`), 'an ordinary page loads none of the Bridge');
  const held = new Set(importers.flatMap((file) => [...importClosure(file, read)]).filter((file) => file.startsWith('cli/')));
  assert.deepEqual([...held].sort(), [...DEPLOYED_BRIDGE_FILES].sort());
  for (const file of held) {
    assert.equal(affectsDeployment(file), true, file);
    assert.doesNotMatch(read(file), /from 'node:|\bBuffer\.|\bprocess\.\w/, `${file} runs in a browser too`);
  }
  assert.equal(affectsDeployment('cli/src/playout/server.ts'), false);
});

test('a new version of a tool builds, for /changelog, and notes that wait for one do not', () => {
  for (const { file } of TOOLS) {
    assert.equal(affectsDeployment(file), false, file);
    assert.equal(DEPLOYED_VERSIONS.has(`${file.split('/')[0]}/package.json`), true, file);
  }
  for (const file of DEPLOYED_VERSIONS) assert.equal(affectsDeployment(file), true, file);
});

test('nothing the site is built from reads NoaCG Creator or the Companion module, but for the change lists', () => {
  // Both folders are denied. The day the site imports or copies a file of theirs, a change to it would never go live.
  const root = fileURLToPath(new URL('..', import.meta.url));
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', 'src', 'api', 'player-host', 'render-worker', 'packs', '*.html', 'vite.config.ts', 'package.json', 'vercel.json', ...DEPLOY_AFFECTING_SCRIPTS],
    { cwd: root, encoding: 'utf8', windowsHide: true }).split('\n').filter((file) => /\.(ts|tsx|mjs|cjs|js|json|html|css)$/.test(file) && affectsDeployment(file));
  assert.ok(files.length > 500 && files.includes('vite.config.ts'), `expected the site's own files, got ${files.length}`);
  // A path into the folder, in quotes or relative; not the word in a sentence and not a link to it on GitHub.
  const path = /(?:['"`(]|(?:\.{1,2}\/)+)(?:creator|companion-module)\/[\w.*-]/;
  const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/https?:\/\/\S+/g, '');
  const readers = files.filter((file) => file !== 'scripts/deploy-affecting-paths.mjs' && statSync(join(root, file), { throwIfNoEntry: false }) && path.test(code(readFileSync(join(root, file), 'utf8'))));
  assert.deepEqual(readers, ['scripts/changelog.mjs'], 'reads a folder whose changes build no site (NEVER_DEPLOYED_DIRS)');
  for (const line of ["import x from '../../creator/src/a.mjs'", "readFileSync('companion-module/src/a.ts')"]) assert.match(line, path);
});

test('scripts/ is denied except the ones build:vercel runs', () => {
  assert.equal(affectsDeployment('scripts/jobs.mjs'), false);
  assert.equal(affectsDeployment('scripts/auto-merge.mjs'), false);
  assert.equal(affectsDeployment('scripts/gates.mjs'), false);
  for (const kept of DEPLOY_AFFECTING_SCRIPTS) {
    assert.equal(affectsDeployment(kept), true, `${kept} runs at deploy time and must trigger a build`);
  }
});

test('every artifact-producing script the install and build commands run is named in the allow list', () => {
  // The trap this closes: adding a check to `build:vercel` without naming it here means changing
  // that check no longer triggers the build that runs it.
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const vercelJson = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  const line = `${pkg.scripts['build:vercel']} ${vercelJson.buildCommand ?? ''}`;
  const referenced = [...line.matchAll(/scripts\/[\w-]+\.mjs/g)].map((m) => m[0]);
  assert.ok(referenced.length > 0, 'expected build:vercel to name at least one script');
  const postinstall = [...pkg.scripts.postinstall.matchAll(/scripts\/[\w-]+\.mjs/g)]
    .map((m) => m[0]).filter((script) => !VITE_SERVE_ONLY_SCRIPTS.has(script));
  assert.ok(postinstall.includes('scripts/build-player-host.mjs'), 'expected postinstall to build the player host');
  for (const script of new Set([...referenced, ...postinstall])) {
    assert.equal(
      DEPLOY_AFFECTING_SCRIPTS.has(script),
      true,
      `${script} runs during the Vercel build but is missing from DEPLOY_AFFECTING_SCRIPTS`,
    );
  }
});

test('every script vite.config.ts loads is named in the allow list', () => {
  // The Vercel build loads vite.config.ts, and with it every script it imports and every script
  // those import: a page generator, the catalog index, the Skew Protection pinning. Changing one
  // changes what is deployed. The dev-server-only plugins are the named exception.
  const loaded = new Set();
  const walk = (file) => {
    const code = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    for (const m of code.matchAll(/(?:from|import\()\s*'(\.{1,2}\/[\w./-]+\.mjs)'/g)) {
      const next = join(dirname(file), m[1]).replace(/\\/g, '/');
      if (!next.startsWith('scripts/') || loaded.has(next) || VITE_SERVE_ONLY_SCRIPTS.has(next)) continue;
      loaded.add(next);
      walk(next);
    }
  };
  walk('vite.config.ts');
  assert.ok(loaded.has('scripts/skewProtectionPlugin.mjs'), 'expected vite.config.ts to import its plugins');
  const missing = [...loaded].filter((script) => !DEPLOY_AFFECTING_SCRIPTS.has(script));
  assert.deepEqual(missing, [], 'loaded by the Vercel build but missing from DEPLOY_AFFECTING_SCRIPTS');
});

test('anything unrecognised builds - the list is a deny list', () => {
  assert.equal(affectsDeployment('some-new-top-level-dir/thing.ts'), true);
  assert.equal(affectsDeployment('player-host/index.html'), true);
  assert.equal(affectsDeployment('weird-file-with-no-extension'), true);
  assert.equal(affectsDeployment('re-design/mock.tsx'), true);
});

test('a directory that merely starts with a denied name still builds', () => {
  // `docs.html` is a real page in this repo, and `docs/` is denied. Prefix matching must not
  // confuse them.
  assert.equal(affectsDeployment('docs.html'), true);
  assert.equal(affectsDeployment('cli-something/file.ts'), true);
  assert.equal(affectsDeployment('e2e-helpers/file.ts'), true);
});

test('what the build makes the Template Library downloads from builds, though it sits under docs/', () => {
  // vite.config.ts turns docs/tutorials/template-library/ into the site's SVG downloads and zips
  // (scripts/svg-files.mjs), README.md included; the library page reads the coverage matrix.
  for (const file of ['docs/tutorials/template-library/SVG/quiz-navy.svg', 'docs/tutorials/template-library/README.md', 'docs/tutorials/template-library/library.json', 'docs/template-library/coverage.json']) {
    assert.equal(affectsDeployment(file), true, file);
  }
  assert.equal(affectsDeployment('docs/template-library/names.json'), false);
  assert.equal(affectsDeployment('docs/tutorials/first-graphic/script.md'), false);
});

test("a What's new note and a roadmap change build, the files beside them do not", () => {
  // The build makes /whats-new, /roadmap and part of the landing page from these. A landed note
  // once stayed off the site until an unrelated change triggered a build.
  const notes = loadUpdates();
  assert.ok(notes.length > 0, 'expected the notes the page shows');
  for (const { file } of notes) assert.equal(affectsDeployment(`docs/whats-new/${file}`), true, file);
  assert.equal(affectsDeployment('ROADMAP.md'), true);
  for (const file of ['docs/whats-new/README.md', 'docs/whats-new/next.md', 'docs/GOALS.md']) {
    assert.equal(affectsDeployment(file), false, file);
  }
});

test('paths are normalised before matching', () => {
  assert.equal(affectsDeployment('docs\\DEPLOYMENT.md'), false, 'backslashes (Windows) must match');
  assert.equal(affectsDeployment('./docs/DEPLOYMENT.md'), false, 'a leading ./ must match');
  assert.equal(affectsDeployment('  src/main.tsx  '), true, 'surrounding whitespace must not matter');
});

test('every denied directory entry ends in a slash', () => {
  // Without the slash the entry becomes a prefix match against sibling names.
  for (const dir of NEVER_DEPLOYED_DIRS) {
    assert.ok(dir.endsWith('/'), `${dir} must end in "/" or it matches sibling paths too`);
  }
});

test('a rename out of the bundle is seen, not hidden behind the destination', () => {
  // git's rename detection prints ONLY the destination for `--name-only`, so moving a component
  // into docs/ or cli/ would report one denied path while genuinely removing code from the bundle.
  // changedFiles passes --no-renames for exactly this; assert against a real repository rather
  // than trusting the flag.
  const repo = mkdtempSync(join(tmpdir(), 'noacg-rename-'));
  try {
    const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'ignore', windowsHide: true });
    git('init', '-q', '.');
    git('config', 'user.email', 'gate@noacg.studio');
    git('config', 'user.name', 'gate');
    mkdirSync(join(repo, 'src'));
    mkdirSync(join(repo, 'docs'));
    writeFileSync(join(repo, 'src/Panel.tsx'), 'export const Panel = () => null;\n');
    writeFileSync(join(repo, 'docs/keep.md'), 'keep\n');
    git('add', '-A');
    git('commit', '-qm', 'one');
    git('mv', 'src/Panel.tsx', 'docs/Panel.md');
    git('commit', '-qm', 'move a component out of the bundle');

    const files = changedFiles('HEAD~1', 'HEAD', repo);
    assert.ok(files.includes('src/Panel.tsx'), `the deleted source must be listed, got ${JSON.stringify(files)}`);
    assert.equal(anyAffectsDeployment(files), true, 'removing a component from the bundle must build');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('lastAffectingCommit walks back over a run of docs-only landings', () => {
  // What the drift alarm asks. Production is expected to serve the newest commit that was BUILT,
  // so a run of documentation landings on top of a src change must resolve to the src change and
  // not to the tip - otherwise every deliberate skip reads as a failed deployment.
  const repo = mkdtempSync(join(tmpdir(), 'noacg-drift-'));
  try {
    const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'ignore', windowsHide: true });
    const sha = (rev) => execFileSync('git', ['rev-parse', rev], { cwd: repo, encoding: 'utf8', windowsHide: true }).trim();
    git('init', '-q', '.');
    git('config', 'user.email', 'gate@noacg.studio');
    git('config', 'user.name', 'gate');
    mkdirSync(join(repo, 'src'));
    mkdirSync(join(repo, 'docs'));
    writeFileSync(join(repo, 'src/app.ts'), 'export const v = 1;\n');
    git('add', '-A');
    git('commit', '-qm', 'ship the app');
    const deployed = sha('HEAD');

    for (const n of [1, 2, 3]) {
      writeFileSync(join(repo, `docs/note-${n}.md`), `note ${n}\n`);
      git('add', '-A');
      git('commit', '-qm', `write note ${n}`);
    }
    assert.notEqual(sha('HEAD'), deployed, 'the tip must have moved past the deployed commit');
    assert.equal(lastAffectingCommit('HEAD', repo), deployed, 'must walk back to the src commit');

    // And once real code lands again, the tip is what production owes.
    writeFileSync(join(repo, 'src/app.ts'), 'export const v = 2;\n');
    git('add', '-A');
    git('commit', '-qm', 'change the app');
    assert.equal(lastAffectingCommit('HEAD', repo), sha('HEAD'));
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('lastAffectingCommit returns null when nothing in reach was ever deployable', () => {
  const repo = mkdtempSync(join(tmpdir(), 'noacg-drift-none-'));
  try {
    const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'ignore', windowsHide: true });
    git('init', '-q', '.');
    git('config', 'user.email', 'gate@noacg.studio');
    git('config', 'user.name', 'gate');
    writeFileSync(join(repo, 'README.md'), 'hello\n');
    git('add', '-A');
    git('commit', '-qm', 'docs only');
    // The drift check must treat this as "nothing to compare", never as drift.
    assert.equal(lastAffectingCommit('HEAD', repo), null);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('a mixed changeset builds, and an all-denied one does not', () => {
  assert.equal(anyAffectsDeployment(['docs/A.md', 'src/main.tsx']), true);
  assert.equal(anyAffectsDeployment(['docs/A.md', 'e2e/b.spec.ts', 'AGENTS.md']), false);
  assert.equal(anyAffectsDeployment([]), false);
});

test('a docs-only landing builds main when the last deployment never went live', () => {
  const repo = mkdtempSync(join(tmpdir(), 'noacg-ignore-build-'));
  try {
    const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', windowsHide: true }).trim();
    const commit = (file, text) => {
      mkdirSync(dirname(join(repo, file)), { recursive: true });
      writeFileSync(join(repo, file), text);
      git('add', '-A');
      git('commit', '-qm', `write ${file}`);
      return git('rev-parse', 'HEAD');
    };
    git('init', '-q', '.');
    git('config', 'user.email', 'gate@noacg.studio');
    git('config', 'user.name', 'gate');
    const older = commit('src/app.ts', 'export const v = 1;\n');
    const held = commit('src/app.ts', 'export const v = 2;\n');
    const docs = commit('docs/note.md', 'note\n');
    // Vercel's ignoreCommand: exit 0 skips the build, exit 1 builds.
    const decide = (live) => spawnSync(process.execPath, [fileURLToPath(new URL('./vercel-ignore-build.mjs', import.meta.url))], {
      cwd: repo,
      encoding: 'utf8',
      windowsHide: true,
      env: {
        ...process.env,
        VERCEL_GIT_COMMIT_REF: 'main',
        VERCEL_GIT_COMMIT_SHA: docs,
        VERCEL_GIT_PREVIOUS_SHA: held,
        NOACG_LIVE_VERSION_URL: `data:application/json,${encodeURIComponent(JSON.stringify(live))}`,
      },
    });
    assert.equal(decide({ commit: held }).status, 0, 'the change is live, so the docs landing is skipped');
    const rebuilt = decide({ commit: older });
    assert.equal(rebuilt.status, 1, 'the change was built but never went live');
    assert.match(rebuilt.stdout, /since the live commit are deploy-affecting \(src\/app\.ts\)/);
    assert.equal(decide({}).status, 1, 'an unreadable live commit builds');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});
