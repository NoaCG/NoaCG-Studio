// guards: .github/workflows/ci.yml, .github/actions/node-modules/action.yml, .github/actions/playwright-chromium/action.yml, package.json, e2e/catalog-baseline.json, vite.config.ts
// Every file a catalog job in CI runs must raise the catalog run when it changes (#3280), and so
// must an edit of the job itself or of a composite action it uses (#3300).
//
// The catalog jobs in .github/workflows/ci.yml run only when the plan sets `catalog`. A script one
// of them runs, or a file such a script reads, that the planner does not tie to that flag can
// change without the gate that runs it: scripts/check-catalog-emit.mjs, the job's first step,
// planned no run at all until #3280. This test reads the job list from ci.yml, so a script added to
// a catalog job is checked the day it is added. It follows what a script loads through its imports,
// the paths a config names in quotes, and `new URL(..., import.meta.url)` reads; a file read any
// other way is not seen, and neither is a command a config starts (its `webServer`, the dev
// server, whose modules the planner's own dev-server rule answers). The catalog specs a config's
// testDir holds are e2e/catalog/, a trigger.
//
// The job's own definition lives under `.github/`, which the planner ignores for the offline suite.
// An edit of the job's block (or the workflow's top-level keys) raises the run, an edit elsewhere in
// ci.yml does not; the tests below make each kind of edit to the real ci.yml.
//
// The offline setup modules (e2e-workers, jobs-store, command-match, ...) are loaded by the catalog
// config too, but a fault in one breaks every offline spec at setup, so the planner runs the
// critical journeys for them instead (#1334). They are held to that: selected, not `none`.
//
// The composite actions the job uses are followed too (#3308): `.github/actions/node-modules` runs
// `npm run postinstall` before any step, so the scripts that chain runs must raise the run as well.
// The dev server the config starts is checked below against the planner's exemptions (#3303).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { CI_WORKFLOW, DEV_SERVER_OUTSIDE_CATALOG, catalogJobActions, catalogJobs, devServerModules, filesRun, importClosure, planFor, runCommands, suiteSetupModules, workflowContext } from './e2e-affected.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const texts = new Map();
const read = (file) => {
  if (!texts.has(file)) {
    try {
      texts.set(file, readFileSync(join(ROOT, file), 'utf8'));
    } catch {
      texts.set(file, null);
    }
  }
  return texts.get(file);
};

const workflow = read('.github/workflows/ci.yml');
const scripts = JSON.parse(read('package.json')).scripts;

/** The `run:` commands of every job that reads the plan's catalog flag, and of the composite actions those jobs use (#3308). */
function catalogJobCommands(workflow) {
  // The planner's own reading of the jobs, so this test and its rule cannot disagree on which they are.
  const actions = [...catalogJobActions(workflow, read)].map((dir) => read(`${dir}/action.yml`) ?? read(`${dir}/action.yaml`) ?? '');
  return [...catalogJobs(workflow), ...actions.map((text) => text.split('\n'))].flatMap(runCommands);
}

/** Every repo file the catalog jobs' commands run directly. */
const catalogJobRoots = (workflow) => new Set(catalogJobCommands(workflow).flatMap((c) => [...filesRun(c, scripts)]));

/** A file's imports, the files it names by quoted path (a config's reporter and globalSetup), and the files it reads through `new URL(..., import.meta.url)`, followed through. */
const loadsCache = new Map();
function loads(root) {
  if (!loadsCache.has(root)) loadsCache.set(root, walk(root));
  return loadsCache.get(root);
}

function walk(root) {
  const found = new Set();
  const queue = [root];
  while (queue.length) {
    const file = queue.pop();
    if (found.has(file)) continue;
    for (const f of importClosure(file, read)) {
      found.add(f);
      const text = read(f) ?? '';
      const dir = f.includes('/') ? f.slice(0, f.lastIndexOf('/') + 1) : '';
      const named = [
        ...[...text.matchAll(/['"]\.\/((?:scripts|e2e)\/[^'"\s]+\.[cm]?[jt]s)['"]/g)].map((m) => m[1]),
        ...[...text.matchAll(/\bnew URL\(\s*['"](\.{1,2}\/[^'"]+\.\w+)['"]\s*,\s*import\.meta\.url/g)].map((m) => new URL(m[1], `file:///${dir}`).pathname.slice(1)),
      ];
      for (const n of named) if (!found.has(n) && read(n) !== null) queue.push(n);
    }
  }
  return found;
}

const setup = suiteSetupModules(read);
const plans = new Map();
const planOf = (file) => {
  if (!plans.has(file)) plans.set(file, planFor([file], { suiteSetup: setup }));
  return plans.get(file);
};

/** What the catalog jobs load, and which of it would not raise the catalog run (an offline setup module: would plan nothing). */
function unraised(workflow) {
  const loaded = new Set([...catalogJobRoots(workflow)].flatMap((root) => [...loads(root)]));
  const missing = [];
  for (const file of loaded) {
    // App source the gate bundles (src/templates/catalog.ts and its 700-odd imports) is the
    // catalog reach's to answer, with its own tests in e2e-affected.test.mjs; planning each one
    // here would add seconds to every build for no rule of this test's.
    if (file.startsWith('src/')) continue;
    const plan = planOf(file);
    if (setup.offline.has(file) ? plan.mode === 'none' : !plan.catalog) missing.push(file);
  }
  return { loaded, missing };
}

test('the catalog job in ci.yml is found, with both of its steps', () => {
  // Without this the test below could pass by reading nothing.
  assert.ok(catalogJobCommands(workflow).length > 0, 'no job in ci.yml is gated on needs.plan.outputs.catalog');
  const files = catalogJobRoots(workflow);
  assert.ok(files.has('scripts/check-catalog-emit.mjs'), [...files].join(', '));
  assert.ok(files.has('playwright.catalog.config.ts'), [...files].join(', '));
});

test('the setup scripts the catalog job\'s actions run are followed (#3308)', () => {
  // `npm run postinstall` in .github/actions/node-modules, run before the catalog job's first step.
  const files = catalogJobRoots(workflow);
  for (const file of ['scripts/dev-port.mjs', 'scripts/gen-video-font-css.mjs', 'scripts/build-player-host.mjs']) assert.ok(files.has(file), file);
});

test('every module the dev server loads raises the catalog run, or is exempt by name (#3303)', () => {
  // The catalog config starts `npm run dev` as its webServer, which loads vite.config.ts and these.
  const devServer = devServerModules();
  const missing = [...devServer].filter((f) => !DEV_SERVER_OUTSIDE_CATALOG.has(f) && !planOf(f).catalog);
  assert.deepEqual(missing, [], `a change to these plans no catalog run and is not exempt: ${missing.join(', ')}`);
  // An exemption names a module the dev server still loads, and nothing else raises the run for it.
  for (const f of DEV_SERVER_OUTSIDE_CATALOG) {
    assert.ok(devServer.has(f), `${f} is exempt but the dev server no longer loads it`);
    assert.equal(planOf(f).catalog, false, `${f} is exempt and still raises the catalog run`);
  }
  // The ones whose output the catalog run reads, by name: which file `/app` is, its HTML transform,
  // and the /api/ai/config answer the offline guard fetches in the catalog run's globalSetup.
  for (const f of ['scripts/app-clean-url.mjs', 'scripts/site-nav.mjs', 'scripts/aiDevPlugin.mjs', 'scripts/apiRouteTable.mjs']) assert.equal(planOf(f).catalog, true, f);
});

test('every file a catalog job runs raises the catalog run when it changes', () => {
  const { loaded, missing } = unraised(workflow);
  assert.ok(loaded.has('e2e/catalog-baseline.json'), 'the fingerprints check-catalog-emit reads by path were not followed');
  assert.deepEqual(missing, [], `a change to these plans no catalog run: ${missing.join(', ')}`);
});

test('the emit gate and its fingerprints raise the catalog run', () => {
  // Named, so a weakened reading above cannot pass these silently.
  assert.equal(planFor(['scripts/check-catalog-emit.mjs']).catalog, true);
  assert.equal(planFor(['e2e/catalog-baseline.json']).catalog, true);
});

test('a script added to a catalog job without a planner rule is reported', () => {
  const added = workflow.replace('        run: npm run check:catalog-emit', '        run: npm run check:catalog-emit && node scripts/new-catalog-gate.mjs');
  assert.notEqual(added, workflow, 'the catalog emit step moved; update this test');
  // Not on disk, so it has nothing to follow: the shape of a new gate script with no planner rule.
  assert.deepEqual(unraised(added).missing, ['scripts/new-catalog-gate.mjs']);
});

/** ci.yml with `from` replaced by `to`. `from` must occur once, so a moved or repeated line cannot edit the wrong job. */
function edit(from, to) {
  assert.equal(workflow.split(from).length, 2, `ci.yml must hold ${JSON.stringify(from)} exactly once; update this test`);
  return workflow.replace(from, to);
}
const planEdit = (after) => planFor([CI_WORKFLOW], { ciWorkflow: { before: workflow, after }, catalogActions: new Set() });

test('an edit inside the catalog job raises the catalog run (#3300)', () => {
  const edits = {
    'a step command': edit('        run: npm run test:e2e:catalog\n', '        run: npm run test:e2e:catalog -- --grep nothing\n'),
    'its env': edit('          TMPDIR: ${{ runner.temp }}\n        run: npm run test:e2e:catalog\n', '          TMPDIR: /nowhere\n        run: npm run test:e2e:catalog\n'),
    'its timeout': edit('    timeout-minutes: 25\n    steps:\n      - uses: actions/checkout@v5\n', '    timeout-minutes: 5\n    steps:\n      - uses: actions/checkout@v5\n'),
    'an action it uses': edit('      - uses: ./.github/actions/playwright-chromium\n\n      # The cheap half first', '      # The cheap half first'),
    'the workflow env every job reads': edit('\npermissions:\n', '\nenv:\n  NODE_OPTIONS: --max-old-space-size=64\n\npermissions:\n'),
  };
  for (const [what, after] of Object.entries(edits)) assert.equal(planEdit(after).catalog, true, what);
});

test('an edit elsewhere in ci.yml, or a comment in the catalog job, plans no catalog run (#3300)', () => {
  const edits = {
    'another job': edit("claude-code: ['2.1.287', '2.1.295']", "claude-code: ['2.1.287', '2.1.296']"),
    'a comment in the catalog job': edit('      # The cheap half first, and on purpose.', '      # The cheap half first, on purpose.'),
    'a blank line in the catalog job': edit('        run: npm run check:catalog-emit\n', '        run: npm run check:catalog-emit\n\n'),
    'the workflow name': edit('\nname: CI\n', '\nname: CI checks\n'),
    'a trigger': edit('\non:\n', '\non:\n  workflow_dispatch:\n'),
    'the concurrency group': edit("  cancel-in-progress: ${{ github.ref != 'refs/heads/main'", "  cancel-in-progress: ${{ github.ref != 'refs/heads/mainline'"),
  };
  for (const [what, after] of Object.entries(edits)) {
    assert.notEqual(after, workflow, what);
    const plan = planEdit(after);
    assert.equal(plan.catalog, false, what);
    assert.equal(plan.mode, 'none', what);
  }
});

test('inside a block scalar a comment or a blank line is part of the command', () => {
  // A heredoc's `#` line and a blank line after a `\\` continuation both change what the step runs.
  const block = edit('        run: npm run test:e2e:catalog\n', '        run: |\n          cat > cfg.yml <<EOF\n          # a: 1\n          EOF\n          npm run test:e2e:catalog \\\n            --quiet\n');
  const heredoc = block.replace('          # a: 1\n', '          # a: 2\n');
  const split = block.replace('npm run test:e2e:catalog \\\n', 'npm run test:e2e:catalog \\\n\n');
  assert.equal(planFor([CI_WORKFLOW], { ciWorkflow: { before: block, after: heredoc }, catalogActions: new Set() }).catalog, true, 'a heredoc line');
  assert.equal(planFor([CI_WORKFLOW], { ciWorkflow: { before: block, after: split }, catalogActions: new Set() }).catalog, true, 'a blank line in a command');
  // A blank line between the block and the next key is not part of it.
  const spaced = block.replace('            --quiet\n', '            --quiet\n\n');
  assert.equal(planFor([CI_WORKFLOW], { ciWorkflow: { before: block, after: spaced }, catalogActions: new Set() }).catalog, false, 'a blank line after the block');
});

test('a comment on the catalog job header still finds the job', () => {
  const commented = edit('\n  e2e-catalog:\n', '\n  e2e-catalog: # the calibration gate\n');
  const [job] = catalogJobs(commented);
  assert.match(job[0], /^ {2}e2e-catalog:/);
});

test('an edit of ci.yml the plan cannot see raises the catalog run', () => {
  // `--files` and any caller without the diff: the edit is unknown, so the gate runs.
  assert.equal(planFor([CI_WORKFLOW], { catalogActions: new Set() }).catalog, true);
  // A ci.yml added or removed whole changes the job.
  assert.equal(planFor([CI_WORKFLOW], { ciWorkflow: { before: null, after: workflow }, catalogActions: new Set() }).catalog, true);
  assert.equal(planFor([CI_WORKFLOW], { ciWorkflow: { before: workflow, after: null }, catalogActions: new Set() }).catalog, true);
});

test('the composite actions the catalog job uses raise the catalog run, and no other action does (#3300)', () => {
  const used = catalogJobActions(workflow, read);
  assert.ok(used.has('.github/actions/node-modules'), [...used].join(', '));
  assert.ok(used.has('.github/actions/playwright-chromium'), [...used].join(', '));
  for (const dir of used) assert.equal(planFor([`${dir}/action.yml`]).catalog, true, dir);
  // Read from the checkout when not given, as the CLI plans it.
  assert.equal(planFor(['.github/actions/node-modules/action.yml']).catalog, true);
  assert.equal(planFor(['.github/actions/audio-ffmpeg/action.yml']).catalog, false, 'an action the catalog job never uses');
  // An action reached only through another local action counts too.
  const nested = (file) => ({ '.github/actions/node-modules/action.yml': 'runs:\n  steps:\n    - uses: ./.github/actions/inner\n' })[file] ?? null;
  assert.ok(catalogJobActions(workflow, nested).has('.github/actions/inner'));
});

test('the CLI hands the planner both sides of a ci.yml edit', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ci-workflow-'));
  try {
    const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'user.name', 'test');
    git('config', 'commit.gpgsign', 'false');
    mkdirSync(join(dir, '.github', 'workflows'), { recursive: true });
    writeFileSync(join(dir, CI_WORKFLOW), workflow);
    git('add', '.');
    git('commit', '-q', '-m', 'base');
    const base = git('rev-parse', 'HEAD').trim();
    const after = edit('          TMPDIR: ${{ runner.temp }}\n        run: npm run test:e2e:catalog\n', '          TMPDIR: /nowhere\n        run: npm run test:e2e:catalog\n');
    writeFileSync(join(dir, CI_WORKFLOW), after);
    assert.deepEqual(workflowContext(base, ['e2e/x.spec.ts'], dir), {}, 'no ci.yml in the change, nothing read');
    assert.deepEqual(workflowContext(base, [CI_WORKFLOW], dir), { ciWorkflow: { before: workflow, after } });
    assert.deepEqual(workflowContext('no-such-ref', [CI_WORKFLOW], dir), {}, 'git cannot answer: unknown, which raises');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
