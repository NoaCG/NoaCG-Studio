// `npm run test:e2e:affected` is the PER-MERGE gate (docs/DEPLOYMENT.md, AGENTS.md "Verifying
// changes"), and it can spawn TWO Playwright processes: the mapped-or-full suite, then the
// catalog calibration tripwire under its own config. Whatever it exits with is the whole verdict
// a person or a CI step reads.
//
// That makes the aggregation a silent-failure surface: report only the LAST run's status and a
// red suite followed by a green catalog gate exits 0. Nobody would notice - the failure list is
// thousands of lines above the prompt, and the headline says the gate passed. The repo has
// already been burned twice by trusting a headline over a failure list (~/.claude memory,
// "Pipe masks exit codes"), so the rule is pinned here rather than left to a careful reading of
// the runner.
//
// `runPlan` takes its spawner as an argument for exactly this reason: the behaviour can be
// driven with fake exit codes, with no dev server, no browser and no minutes on the clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MAX_SHARDS,
  catalogForChange,
  catalogSince,
  branchBase,
  catalogReachOf,
  changedFilesSince,
  checkoutCatalogReach,
  copyContext,
  headIsMainMerge,
  helperImporters,
  checkoutRawImporters,
  devServerModules,
  suiteSetupModules,
  setupActionScripts,
  checkoutSuiteSetup,
  helperReach,
  importClosure,
  integrationBase,
  localRunPolicy,
  inCatalogReach,
  outsideCatalog,
  packShards,
  parseArgs,
  planFor,
  rawImportEdges,
  runPlan,
  runsFor,
  shardsFor,
  shellArg,
  specFilterArg,
  summariseRuns,
} from './e2e-affected.mjs';
import { copyEdit, cssEditClasses, phraseMeets, scanScript, specsNaming } from './e2e-affected-copy.mjs';
import {
  budgetMinutes,
  predictShardMinutes,
  readTable,
  specFilesOnDisk,
  SHARD_CAP_MINUTES,
  SHARD_SAFETY_MINUTES,
} from './e2e-durations.mjs';

const E2E_DIR = fileURLToPath(new URL('../e2e/', import.meta.url));

// The CLI reads the nightly's traced map (scripts/e2e-traced.mjs), and a map older than its limit
// escalates. The CLI tests here pin the CURATED behaviour, so they hand it a fresh, empty map
// rather than the committed one, whose age depends on the day the build runs.
const FRESH_EMPTY_MAP = join(mkdtempSync(join(tmpdir(), 'e2e-traced-')), 'map.json');
writeFileSync(FRESH_EMPTY_MAP, JSON.stringify({ version: 1, sha: 'test', tracedAt: new Date().toISOString(), specs: 0, files: {} }));
const CLI_ENV = { ...process.env, NOACG_E2E_TRACED_MAP: FRESH_EMPTY_MAP };

/**
 * Specs that ENUMERATE a catalog collection - `CATALOG`, `TYPES`, `KITS` or `PACKS` - rather
 * than pulling one design out by id. They are the specs whose assertions move when a design is
 * added, so they are exactly the specs a `src/templates/` change has to select.
 */
function catalogEnumeratingSpecs() {
  const collection = /(?:import|const)\s*\{[^}]*\b(?:CATALOG|TYPES|KITS|PACKS)\b[^}]*\}/;
  return readdirSync(E2E_DIR)
    .filter((f) => f.endsWith('.spec.ts'))
    .filter((f) => collection.test(readFileSync(join(E2E_DIR, f), 'utf8')));
}

/**
 * Specs that RECONSTRUCT a preset's emitted region - they import the preset registry and call
 * `emit()` themselves to build a legacy twin, then measure it against the interpreter that
 * actually ships. The emitted region is authored under `src/templates/`, so those specs' whole
 * subject moves when a preset there changes.
 */
function emitReconstructingSpecs() {
  return readdirSync(E2E_DIR)
    .filter((f) => f.endsWith('.spec.ts'))
    .filter((f) => readFileSync(join(E2E_DIR, f), 'utf8').includes('presetRegistry'));
}

/** A spawner that returns canned statuses in order, and records what it was asked to run. */
function fakeRunner(...statuses) {
  const seen = [];
  const run = (r) => {
    seen.push(r.name);
    return statuses.length > 0 ? statuses.shift() : 0;
  };
  run.seen = seen;
  return run;
}

const SUBSET_WITH_CATALOG = { mode: 'subset', specs: ['sports.spec.ts'], catalog: true };


// cicd-followup cf12: a product change plans the critical journeys beside its own selection, so an
// exact plan over the real headers is its own specs plus CRITICAL.
const withCritical = (specs) => [...new Set([...specs, ...CRITICAL])].sort();
/** What the CLI answers for `specs`: a journey in quarantine leaves the blocking list by the
 *  store's rule and is named beside it, so quarantining one never turns this file red. */
const splitByStore = (specs) => splitQuarantined(specs, quarantinedSpecs(readQuarantine()));

test('a deleted spec plans nothing, and a spec still on disk is planned', () => {
  // A branch that deletes a spec lists it in its diff like any other change. Planning the name
  // handed CI a ghost file, and emitJson refuses a plan that names a file which does not exist,
  // so the whole E2E plan went red on a branch whose only fault was removing a dead spec.
  const onDisk = ['kept.spec.ts'];
  const { mode, specs } = planFor(['e2e/gone.spec.ts', 'e2e/kept.spec.ts'], { specsOnDisk: onDisk });
  assert.equal(mode, 'subset');
  assert.deepEqual(specs, ['kept.spec.ts']);
  // Only deletions: nothing to run at all.
  assert.equal(planFor(['e2e/gone.spec.ts'], { specsOnDisk: onDisk }).mode, 'none');
  // Without the list the function reasons about names only, as before.
  assert.deepEqual(planFor(['e2e/gone.spec.ts']).specs, ['gone.spec.ts']);
});

test('a screenshot baseline plans the spec that compares against it, and only that', () => {
  const picture = 'e2e/playout-baseline.spec.ts-snapshots/mixed-1366x768-chromium-linux.png';
  const { mode, specs, unmapped } = planFor([picture], { specsOnDisk: ['playout-baseline.spec.ts'] });
  assert.equal(mode, 'subset');
  assert.deepEqual(specs, ['playout-baseline.spec.ts']);
  assert.deepEqual(unmapped, []);
  assert.equal(planFor([picture], { specsOnDisk: [] }).mode, 'none', 'a removed spec has no pictures left to compare');
});

test('a failed suite is not hidden by a catalog gate that passes afterwards', () => {
  const run = fakeRunner(1, 0);
  const { status, runs } = runPlan(SUBSET_WITH_CATALOG, run);

  assert.equal(status, 1, 'the overall status must stay red');
  assert.deepEqual(run.seen, ['suite', 'catalog gate'], 'both runs still execute');
  assert.deepEqual(
    runs.map((r) => [r.name, r.status]),
    [
      ['suite', 1],
      ['catalog gate', 0],
    ],
  );
});

test('the first failure keeps its own exit code, rather than being flattened to 1', () => {
  // Playwright exits 1 for test failures but other codes exist (e.g. a config or worker fault).
  // Reporting the FIRST failure's code keeps that distinction reachable.
  const { status } = runPlan(SUBSET_WITH_CATALOG, fakeRunner(2, 1));
  assert.equal(status, 2);
});

test('a failure in the second run is reported too', () => {
  const { status } = runPlan(SUBSET_WITH_CATALOG, fakeRunner(0, 1));
  assert.equal(status, 1);
});

test('all-successful runs still return success', () => {
  const run = fakeRunner(0, 0);
  const { status } = runPlan(SUBSET_WITH_CATALOG, run);
  assert.equal(status, 0);
  assert.deepEqual(run.seen, ['suite', 'catalog gate']);
});

test('a spawn that never reported an exit code counts as a failure', () => {
  // spawnSync reports `status: null` when the process was killed by a signal or failed to start.
  // Treating that as 0 is the same false green by another route.
  assert.equal(runPlan(SUBSET_WITH_CATALOG, fakeRunner(null, 0)).status, 1);
  assert.equal(runPlan(SUBSET_WITH_CATALOG, fakeRunner(undefined, 0)).status, 1);
});

test('the run list matches the plan - and an empty spec list never reaches Playwright', () => {
  // `full` deliberately runs Playwright with no spec arguments (that IS the whole suite); a
  // `subset` with an empty list must run NOTHING, because those two spell the same command line.
  assert.deepEqual(runsFor({ mode: 'full', specs: [], catalog: true }).map((r) => r.name), [
    'suite',
    'catalog gate',
  ]);
  assert.deepEqual(runsFor({ mode: 'subset', specs: ['ux.spec.ts'], catalog: false }).map((r) => r.args), [
    ['playwright', 'test', specFilterArg('ux.spec.ts')],
  ]);
  assert.deepEqual(runsFor({ mode: 'none', specs: [], catalog: true }).map((r) => r.name), ['catalog gate']);
  assert.deepEqual(runsFor({ mode: 'none', specs: [], catalog: false }), []);
});

test('a subset run names its files for the run-integrity check; a full run names none (issue #1868)', () => {
  const seen = [];
  runPlan(SUBSET_WITH_CATALOG, (r) => { seen.push([r.name, r.env]); return 0; });
  assert.deepEqual(seen, [['suite', { NOACG_E2E_EXPECTED_SPECS: 'sports.spec.ts' }], ['catalog gate', undefined]],
    'the catalog gate is another config and must not inherit the suite list');
  const full = [];
  runPlan({ mode: 'full', specs: [], catalog: false }, (r) => { full.push(r.env); return 0; });
  assert.deepEqual(full, [undefined], 'a full run has no list: every spec is expected');
  // The run selects exactly the listed files: a bare name would also select longer names ending in it.
  const [suite] = runsFor({ mode: 'subset', specs: ['control.spec.ts'], catalog: false });
  const filter = new RegExp(suite.args[2]);
  assert.ok(filter.test('/repo/e2e/control.spec.ts'));
  assert.ok(!filter.test('/repo/e2e/ai-more-control.spec.ts'));
  // And the spawn shell hands that filter to Playwright unchanged.
  if (process.platform !== 'win32') {
    const echoed = spawnSync(`printf %s ${shellArg(suite.args[2])}`, { shell: true, encoding: 'utf8', windowsHide: true }).stdout;
    assert.equal(echoed, suite.args[2]);
  }
});

test('nothing to run is a pass, and spawns nothing', () => {
  const run = fakeRunner();
  const { status, runs } = runPlan({ mode: 'none', specs: [], catalog: false }, run);
  assert.equal(status, 0);
  assert.deepEqual(runs, []);
  assert.deepEqual(run.seen, []);
});

test('the summary names which run went red', () => {
  const { status, runs } = runPlan(SUBSET_WITH_CATALOG, fakeRunner(1, 0));
  const line = summariseRuns(runs, status);
  assert.match(line, /suite FAILED \(exit 1\)/);
  assert.match(line, /catalog gate passed/);
  assert.match(line, /Overall: FAILED \(exit 1\)/);

  const green = runPlan(SUBSET_WITH_CATALOG, fakeRunner(0, 0));
  assert.match(summariseRuns(green.runs, green.status), /Overall: passed/);
});

// ── The mapping's own hole, pinned ──────────────────────────────────────────
//
// THE RULE: adding a design must select every spec that enumerates the catalog. Those specs
// assert over the collection the design was added to, so they are the ones whose expectations a
// catalog change can invalidate - and a mapping that omits one produces the failure mode this
// script says it does not have, running FEWER specs with no alarm attached.
//
// Six of them were omitted for months. On 2026-08-08 ten designs landed on
// claude/new-session-d34962, `competition-pack.spec.ts` went stale on its per-category counts,
// and every gate stayed green: the local affected run never named the spec, and neither did any
// CI branch run. It surfaced only because that branch's FIRST push gave CI no diff base
// (`github.event.before` was all zeroes) and the fallback escalated to the full suite - luck,
// not coverage.
//
// The detector is derived, not a list, so a NEW pack spec is covered the day it is written
// rather than the day someone remembers this file.
test('a design added under src/templates selects every spec that enumerates the catalog', () => {
  const enumerating = catalogEnumeratingSpecs();
  assert.ok(enumerating.length >= 10, `expected the detector to find the pack specs, got ${enumerating.length}`);

  const { mode, specs } = planFor(['src/templates/competition/esp09.ts']);
  assert.equal(mode, 'subset', 'a template file is mapped, so it must not escalate');

  const missing = enumerating.filter((s) => !specs.includes(s));
  assert.deepEqual(
    missing,
    [],
    `these specs enumerate the catalog but no src/templates/ change selects them - add a "// covers: src/templates/**" line to their headers: ${missing.join(', ')}`,
  );
});

// THE RULE: a preset change under src/templates must RUN the specs that reconstruct its emit.
//
// This is the catalog hole above one layer down, and it cost main a full day of red. The
// count-from-zero fix (2026-08-27) changed how an infographic's counting builder is positioned;
// anim-engine.spec.ts is the only place the emitted region and the interpreter that replaced it
// are measured against each other, and it was reachable from src/blocks/ alone. Every branch plan
// for that change therefore skipped the one spec whose subject it was, the branch landed green,
// and the nightly found four mismatches on main the next morning.
//
// Derived from the import, not from a list: a second spec that starts building legacy twins is
// covered the day it is written.
test('a preset change under src/templates selects every spec that reconstructs an emit', () => {
  const reconstructing = emitReconstructingSpecs();
  assert.ok(reconstructing.length >= 1, 'expected the detector to find the legacy-twin specs');

  const { mode, specs } = planFor(['src/templates/infographics/igPresets.ts']);
  assert.equal(mode, 'subset', 'a template file is mapped, so it must not escalate');

  const missing = reconstructing.filter((s) => !specs.includes(s));
  assert.deepEqual(
    missing,
    [],
    `these specs rebuild a preset's emitted region but no src/templates/ change selects them - add a "// covers: src/templates/**" line to their headers: ${missing.join(', ')}`,
  );
});

// THE RULE: a change whose only coverage lives in e2e/configured must SAY so. That suite is
// ignored by this planner and unrunnable in CI, so hosted Pro's door, its metering and its
// allowance read-back can break while the offline specs that pin their ABSENCE stay green -
// the quiet failure, one directory over from the catalog hole above.
test('a change only a configured deployment can cover raises the configured flag', () => {
  for (const file of [
    'src/ai/pro/session.ts',
    'api/_lib/pro/status.ts',
    'src/components/wizard/ai/AiStep.tsx',
    'e2e/configured/pro-wizard.spec.ts',
  ]) {
    assert.equal(planFor([file]).configured, true, `${file} must raise the configured flag`);
  }
  // e2e/configured/** is IGNORED for the offline plan, and the flag has to survive that: the
  // spec files themselves are exactly the change whose suite most needs naming.
  const { mode, configured } = planFor(['e2e/configured/pro-wizard.spec.ts']);
  assert.equal(mode, 'none', 'the configured suite is reported, never run by this gate');
  assert.equal(configured, true);
  // And it stays off for an ordinary change, or the line is noise nobody reads.
  assert.equal(planFor(['src/templates/competition/esp09.ts']).configured, false);
});

// THE RULE: a change to the catalog gate's own specs must RUN the catalog gate. Those specs sit
// outside the default suite, so nothing in the spec mapping selects them; left unmapped the change
// escalates to `full`, and a `full` escalation under sprint focus deliberately drops the catalog
// coupling - so editing a catalog spec would be the one change that never executes it. The same
// hole `playwright.catalog.config.ts` was added to close, one directory over.
test('a change to the catalog gate\'s own specs raises the catalog flag', () => {
  for (const file of ['e2e/catalog/catalog-bench.spec.ts', 'e2e/catalog/mark-height.spec.ts']) {
    assert.equal(planFor([file]).catalog, true, `${file} must raise the catalog flag`);
  }
  // …and it stays off for a change that cannot touch catalog output, or the flag means nothing.
  assert.equal(planFor(['src/landing/motion.ts']).catalog, false);
});

// THE SAME RULE ONE STEP OUT: the bench is the catalog gate's measurement, and a bench rule that
// keeps its measurement in its own module would otherwise be editable without ever running the
// gate that proves it stays quiet on 502 shipped designs.
test('the modules the runtime bench measures through raise the catalog flag', () => {
  for (const file of ['src/validation/runtimeBench.ts', 'src/validation/occlusion.ts']) {
    assert.equal(planFor([file]).catalog, true, `${file} must raise the catalog flag`);
  }
});

test('public legal pages select their clean-URL and responsive-layout spec, and the chrome screenshots', () => {
  for (const file of ['terms.html', 'privacy.html', 'src/legal.css']) {
    // The headers alone (`readers: null`); what the route readers add is pinned under ci05 below.
    const { mode, specs } = planFor([file], { readers: null });
    assert.equal(mode, 'subset');
    assert.deepEqual(specs, withCritical(['legal.spec.ts', 'public-chrome-baseline.spec.ts']));
  }
});

// The practice library lives under `docs/`, which is ignored wholesale, but three specs load
// files straight out of it. On 2026-08-30 the branch that grew it from 5 samples to 23 got a
// green CI run with every E2E shard SKIPPED - the plan saw only ignored paths. The carve-out is
// what makes an edit to a file a spec loads plan that spec; the rest of `docs/` stays ignored,
// and so does this folder's own README.
test('the SVG practice library plans the specs that load it, while the rest of docs stays ignored', () => {
  const { mode, specs } = planFor(['docs/svg-samples/scorebug.svg'], { readers: null });
  assert.equal(mode, 'subset');
  assert.deepEqual(specs, ['import-svg-behaviour.spec.ts', 'import-svg.spec.ts', 'motion-presets.spec.ts']);
  assert.equal(planFor(['docs/svg-samples/README.md']).mode, 'none');
  assert.equal(planFor(['docs/VERIFICATION.md']).mode, 'none');
  assert.equal(planFor(['docs/acceptance/owner-queue/example.txt']).mode, 'none');
  // The Template Library: its files plan the specs that import them and the downloads spec that
  // checks the zips the build makes; its README ships in every zip; the coverage matrix feeds the
  // library page's built-in alternatives.
  for (const file of ['docs/tutorials/template-library/SVG/quiz-navy.svg', 'docs/tutorials/template-library/README.md', 'docs/tutorials/template-library/library.json']) {
    const plan = planFor([file], { readers: null });
    for (const spec of ['downloads.spec.ts', 'svg-examples.spec.ts', 'svg-templates.spec.ts']) assert.ok(plan.specs.includes(spec), `${file} plans ${spec}`);
  }
  assert.ok(planFor(['docs/template-library/coverage.json'], { readers: null }).specs.includes('downloads.spec.ts'));
  assert.equal(planFor(['docs/template-library/names.json']).mode, 'none');
});

// The What's new notes are markdown under docs/, so both halves of IGNORE swallowed them and the
// `docs/whats-new/**` lines in the landing and public-chrome headers never ran. Vite builds the
// landing, /whats-new and /roadmap from them and from GOALS.md, so an edit to any of them can move
// a footer the baselines pin.
test("a What's new note or GOALS.md plans the public page specs, while the README and other docs plan nothing", () => {
  for (const input of ['docs/whats-new/2026-10-08.md', 'docs/whats-new/roadmap.md', 'docs/GOALS.md']) {
    const { mode, specs } = planFor([input]);
    assert.equal(mode, 'subset', input);
    assert.deepEqual(specs, ['landing.spec.ts', 'public-chrome-baseline.spec.ts'], input);
  }
  assert.equal(planFor(['docs/whats-new/README.md']).mode, 'none');
  assert.equal(planFor(['docs/ARCHITECTURE.md']).mode, 'none');
  assert.equal(planFor(['docs/GOALS_ARCHIVE.md']).mode, 'none');
});

// THE GUARD for the carve-outs above and the suite-critical scripts: IGNORE runs before the header
// lookup, so a spec that names a docs/ or scripts/ path IGNORE still swallows has a dead `covers:`
// line and nobody is told. Every such file a header names must plan that spec, apart from the
// writers' READMEs and the scripts' own tests (the node --test block in the build runs those).
test('every docs or scripts file a spec header names plans that spec', () => {
  const unread = new Set(['docs/svg-samples/README.md', 'docs/whats-new/README.md']);
  const dead = [];
  const guarded = (f) => f.startsWith('docs/') || (f.startsWith('scripts/') && !f.endsWith('.test.mjs'));
  for (const file of repositoryFiles().filter(guarded)) {
    if (unread.has(file)) continue;
    const named = COVERAGE.filter((c) => c.test(file)).map((c) => c.spec);
    if (named.length === 0) continue;
    const { specs } = planFor([file]);
    for (const spec of named) if (!specs.includes(spec)) dead.push(`${file} -> ${spec}`);
  }
  assert.deepEqual(dead, []);
});

// THE RULE: a change no spec can observe runs no specs, and the agent harness is that kind of
// change for the same reason `.github/` is. Measured over the 119 first-parent commits on `main`
// to 2026-09-04, eight escalated on nothing but `.claude/settings.json` or `.codex/config.toml`
// and each ran the 55-spec, 36.9-minute focus set to prove something Playwright cannot see.
// The regex stops at the directory boundary so `.claude-plugin/` - the PUBLISHED plugin manifest,
// which has a CENTRAL rule of its own - is not swept up by a prefix match on `.claude`.
test('the agent harness plans nothing at all', () => {
  for (const file of [
    '.claude/settings.json',
    '.codex/config.toml',
    '.codex/environments/environment.toml',
    '.agents/skills/cleanup-worktrees/agents/openai.yaml',
    'contracts/retired.json',
    '.agent-workflows/queue-merge.md',
  ]) {
    const plan = planFor([file], { sprintFocus: true });
    assert.equal(plan.mode, 'none', `${file} should plan nothing`);
    assert.deepEqual(plan.unmapped, [], `${file} should be ignored outright, not escalate`);
  }
});

// THE RULE: a test cannot change the thing it tests. The suite-critical carve-out matches on a
// NAME, so `scripts/e2e-affected.test.mjs` was pulled back out of the wholesale `scripts/` ignore
// and escalated to the focus set - an accident of the regex, not a decision. The module it tests
// still escalates, because a mistake THERE is the one mistake that reports `mode: none` and goes
// green having run nothing.
test('a script test plans nothing, while the script it tests still escalates', () => {
  assert.equal(planFor(['scripts/e2e-affected.test.mjs']).mode, 'none');
  assert.equal(planFor(['scripts/e2e-durations.test.mjs']).mode, 'none');
  assert.equal(planFor(['scripts/dev-port.test.mjs']).mode, 'none');
  assert.equal(planFor(['scripts/e2e-affected.mjs']).mode, 'full');
  const focused = planFor(['scripts/e2e-affected.mjs'], { sprintFocus: true });
  assert.equal(focused.mode, 'subset');
  assert.ok(focused.focusApplied);
});

// THE DEV SERVER'S OWN MODULES ARE NEVER IGNORED (#957). `scripts/` is ignored wholesale, and a
// plugin vite.config.ts loads but no list named planned `mode: none`, although every spec boots a
// dev server that loads it. The set is read off the imports, so these are checked both ways: the
// derivation finds every module the issue named, and none of them plans nothing.
test('every module vite.config.ts loads at startup plans specs, and the set is derived from its imports', () => {
  const startup = devServerModules();
  const named = ['eventsDevPlugin', 'meDevPlugin', 'panelBackendPlugin', 'site-nav', 'whats-new', 'roadmap'];
  for (const name of named) assert.ok(startup.has(`scripts/${name}.mjs`), `${name} is found from vite.config.ts`);
  assert.ok(startup.has('scripts/measured.mjs'), 'and what those modules import, two levels down');
  const specsOnDisk = specFilesOnDisk();
  for (const file of [...startup].filter((f) => f.startsWith('scripts/'))) {
    for (const sprintFocus of [false, true]) {
      assert.notEqual(planFor([file], { sprintFocus, specsOnDisk }).mode, 'none', `${file}, sprintFocus ${sprintFocus}`);
    }
  }
  // A startup module the headers name keeps that subset; one they do not name escalates.
  assert.equal(planFor(['scripts/eventsDevPlugin.mjs']).mode, 'full');
  // A script the dev server never loads is still ignored.
  assert.equal(planFor(['scripts/check-workflows.mjs']).mode, 'none');
});

test('the startup closure follows every import form, across extensions, and skips comments and packages', () => {
  const files = new Map([
    ['vite.config.ts', "import x from 'vite';\nimport { a } from './scripts/a.mjs';\n// import { gone } from './scripts/gone.mjs';\n"],
    ['scripts/a.mjs', "import {\n  b,\n} from './b';\nconst c = await import('./lib/c.mjs');\nimport './missing.mjs';\nimport { d } from './d.js';\nimport e from './e';\n"],
    ['scripts/b.mjs', "export * from '../scripts/a.mjs';\n"],
    ['scripts/lib/c.mjs', 'export const c = 1;\n'],
    ['scripts/d.ts', 'export const d = 1;\n'],
    ['scripts/e/index.mjs', 'export default 1;\n'],
    ['scripts/gone.mjs', 'export const g = 1;\n'],
  ]);
  const closure = importClosure('vite.config.ts', (f) => files.get(f) ?? null);
  assert.deepEqual([...closure].sort(), ['scripts/a.mjs', 'scripts/b.mjs', 'scripts/d.ts', 'scripts/e/index.mjs', 'scripts/lib/c.mjs', 'vite.config.ts']);
  // A plugin added to the config plans like any unmapped source, with no edit to the planner.
  const plan = planFor(['scripts/a.mjs'], { devServer: closure });
  assert.equal(plan.mode, 'full');
  assert.deepEqual(plan.unmapped, ['scripts/a.mjs']);
  assert.equal(planFor(['scripts/gone.mjs'], { devServer: closure }).mode, 'none');
});

// WHAT THE PLAYWRIGHT SETUP LOADS IS NEVER IGNORED (#1334). These load before every spec through
// the configs, e2e/_offline-guard.ts (globalSetup) or e2e-runs, and planned `mode: none` or only
// the catalog gate: a fault in one breaks every spec at setup while its own PR ran none. Each now
// plans the critical journeys as a smoke set; the set is derived, so the names are checked both ways.
test('every module the Playwright setup loads plans specs, and the set is derived from the configs', () => {
  const { offline } = checkoutSuiteSetup();
  const specsOnDisk = specFilesOnDisk();
  const smoke = CRITICAL.filter((s) => specsOnDisk.includes(s));
  assert.ok(smoke.length > 0, 'the critical journeys exist');
  const named = ['rules', 'command-match', 'windows-processes', 'contracts-lib', 'frontmatter'];
  for (const name of named) {
    const file = `scripts/${name}.mjs`;
    assert.ok(offline.has(file), `${file} is found from playwright.config.ts`);
    for (const sprintFocus of [false, true]) {
      const plan = planFor([file], { sprintFocus, specsOnDisk, quarantined: [] });
      assert.notEqual(plan.mode, 'none', `${file}, sprintFocus ${sprintFocus}`);
      for (const s of smoke) assert.ok(plan.specs.includes(s), `${file} runs ${s}`);
      assert.deepEqual(plan.setupPlanned, [file]);
    }
  }
  // Every setup script plans something, so a module added to the setup cannot fall silent.
  for (const file of [...offline].filter((f) => f.startsWith('scripts/'))) {
    assert.notEqual(planFor([file], { specsOnDisk }).mode, 'none', file);
  }
  // The reporters count: e2e-run-integrity is named by path, never imported by the offline config.
  assert.ok(offline.has('scripts/e2e-run-integrity.mjs'));
  // The machinery CORE names still escalates, as before.
  for (const file of ['scripts/dev-port.mjs', 'scripts/port-registry.mjs', 'scripts/e2e-runs.mjs', 'scripts/e2e-workers.mjs', 'scripts/execution-profile.mjs']) {
    assert.ok(offline.has(file), file);
    assert.equal(planFor([file]).mode, 'full', file);
    // CORE is never ignored, so a closure that misses one still escalates it.
    assert.equal(planFor([file], { suiteSetup: { offline: new Set(), catalog: new Set() } }).mode, 'full', `${file} without the closure`);
  }
  // dev-port LAUNCHES port-probe, which no import shows: CORE names it.
  assert.equal(planFor(['scripts/port-probe.mjs']).mode, 'full');
  // A reporter loaded only in the nightly trace mode is not PR setup, and does not drag the planner's graph in.
  assert.ok(!offline.has('scripts/e2e-trace-reporter.mjs') && !offline.has('scripts/queue-pr.mjs'));
  // A script nothing in the setup imports is still ignored.
  assert.ok(!offline.has('scripts/check-workflows.mjs'));
  assert.equal(planFor(['scripts/check-workflows.mjs']).mode, 'none');
});

test('the setup closure roots at the config, its imports and the paths it names, not comments', () => {
  const files = new Map([
    ['playwright.config.ts', "import { a } from './scripts/a.mjs';\n// tsconfig maps it to './e2e/_trace.ts'\nexport default { reporter: [\n  ...(process.env.TRACE ? [['./scripts/t.mjs']] : []),\n  ['./scripts/rep.mjs'],\n], globalSetup: 'e2e/_guard.ts' };\n"],
    ['playwright.catalog.config.ts', "import { a } from './scripts/a.mjs';\nexport default { reporter: [['./scripts/cat.mjs']] };\n"],
    ['scripts/a.mjs', 'export const a = 1;\n'],
    ['scripts/rep.mjs', 'export default class {}\n'],
    ['scripts/cat.mjs', 'export default class {}\n'],
    ['e2e/_guard.ts', "import { b } from '../scripts/b.mjs';\n"],
    ['scripts/b.mjs', "import { c } from './c.mjs';\n"],
    ['scripts/c.mjs', 'export const c = 1;\n'],
    ['e2e/_trace.ts', "import { t } from '../scripts/t.mjs';\n"],
    ['scripts/t.mjs', 'export const t = 1;\n'],
  ]);
  const setup = suiteSetupModules((f) => files.get(f) ?? null);
  assert.deepEqual([...setup.offline].sort(), ['e2e/_guard.ts', 'playwright.config.ts', 'scripts/a.mjs', 'scripts/b.mjs', 'scripts/c.mjs', 'scripts/rep.mjs']);
  assert.deepEqual([...setup.catalog].sort(), ['playwright.catalog.config.ts', 'scripts/cat.mjs']);
  const opts = { suiteSetup: setup, devServer: new Set(), critical: ['smoke.spec.ts'], quarantined: [], readers: null, traced: null };
  const deep = planFor(['scripts/c.mjs'], opts);
  assert.deepEqual([deep.mode, deep.specs, deep.setupPlanned], ['subset', ['smoke.spec.ts'], ['scripts/c.mjs']]);
  // Loaded only by the catalog config: only the catalog gate exercises it.
  const cat = planFor(['scripts/cat.mjs'], opts);
  assert.equal(cat.catalog, true);
  assert.deepEqual(cat.specs, []);
  // With every journey quarantined, a setup change escalates rather than plan an empty run.
  assert.equal(planFor(['scripts/c.mjs'], { ...opts, quarantined: ['e2e/smoke.spec.ts'] }).mode, 'full');
  // A caller asking for covering specs only (collision-check) gets no smoke set and no escalation.
  assert.equal(planFor(['scripts/c.mjs'], { ...opts, critical: [] }).mode, 'none');
  // Outside the closure, still ignored.
  assert.equal(planFor(['scripts/t.mjs'], opts).mode, 'none');
});

// THE SCRIPTS A SPEC JOB'S SETUP ACTION RUNS (#3308): `npm ci` or `npm run postinstall` in the
// node-modules action, before any spec. Read off ci.yml, the action and package.json.
test('a script the spec jobs\' setup action runs plans the smoke set and the catalog run', () => {
  const files = new Map([
    ['.github/workflows/ci.yml', [
      'jobs:',
      '  e2e:',
      '    strategy:',
      '      matrix: ${{ fromJSON(needs.plan.outputs.matrix) }}',
      '    steps:',
      '      - uses: ./.github/actions/install',
      '  e2e-catalog:',
      "    if: ${{ needs.plan.outputs.catalog == 'true' }}",
      '    steps:',
      '      - uses: ./.github/actions/install',
      '  build:',
      '    steps:',
      '      - uses: ./.github/actions/build-only',
      '',
    ].join('\n')],
    ['.github/actions/install/action.yml', 'runs:\n  steps:\n    - run: npm ci\n    - run: |\n        npm run postinstall\n'],
    ['.github/actions/build-only/action.yml', 'runs:\n  steps:\n    - run: node scripts/build-only.mjs\n'],
    ['package.json', JSON.stringify({ scripts: { postinstall: 'node scripts/gen.mjs && node scripts/host.mjs', prepare: 'node scripts/prep.mjs', preprepare: 'node scripts/pre.mjs' } })],
    ['scripts/gen.mjs', "import { x } from './gen-lib.mjs';\nconst root = resolve(dirname(fileURLToPath(import.meta.url)), '..');\nawait import(pathToFileURL(join(root, 'src', 'fonts.ts')).href);\nconst hostDir = join(root, 'host');\n"],
    ['src/fonts.ts', "import { y } from './fonts-lib';\n"],
    ['src/fonts-lib.ts', 'export const y = 1;\n'],
    ['scripts/pre.mjs', 'export {};\n'],
    ['scripts/gen-lib.mjs', 'export const x = 1;\n'],
    ['scripts/host.mjs', 'export {};\n'],
    ['scripts/prep.mjs', 'export {};\n'],
    ['scripts/build-only.mjs', 'export {};\n'],
  ]);
  const read = (f) => files.get(f) ?? null;
  // `npm ci` runs the install lifecycle (postinstall, prepare); a job no plan output gates is not followed.
  // A path joined onto the script's repo root is followed: a file through its imports, a directory as a tree.
  assert.deepEqual([...setupActionScripts(read)].sort(), ['host/', 'scripts/gen-lib.mjs', 'scripts/gen.mjs', 'scripts/host.mjs', 'scripts/pre.mjs', 'scripts/prep.mjs', 'src/fonts-lib.ts', 'src/fonts.ts']);
  const setup = suiteSetupModules(read);
  const opts = { suiteSetup: setup, devServer: new Set(), critical: ['smoke.spec.ts'], quarantined: [], readers: null, traced: null };
  for (const file of ['scripts/gen.mjs', 'scripts/gen-lib.mjs']) {
    const plan = planFor([file], opts);
    assert.deepEqual([plan.mode, plan.specs, plan.catalog, plan.setupPlanned], ['subset', ['smoke.spec.ts'], true, [file]], file);
  }
  // Outside scripts/ the file's own rules still apply (an unmapped one escalates), with the flag beside them.
  for (const file of ['src/fonts-lib.ts', 'host/package.json']) {
    const plan = planFor([file], { ...opts, appGraph: null, catalogReach: null, rawImporters: new Map() });
    assert.deepEqual([plan.catalog, plan.setupPlanned], [true, [file]], file);
    assert.ok(plan.mode === 'full' || plan.specs.includes('smoke.spec.ts'), file);
  }
  // With every journey quarantined it escalates rather than plan an empty run.
  assert.equal(planFor(['scripts/gen.mjs'], { ...opts, quarantined: ['e2e/smoke.spec.ts'] }).mode, 'full');
  assert.equal(planFor(['scripts/build-only.mjs'], opts).mode, 'none');
});

test('the node-modules action\'s postinstall scripts plan the smoke set and the catalog run (#3308)', () => {
  const installs = checkoutSuiteSetup().install;
  for (const file of ['scripts/dev-port.mjs', 'scripts/gen-video-font-css.mjs', 'scripts/build-player-host.mjs', 'src/video/videoFonts.ts', 'player-host/']) assert.ok(installs.has(file), file);
  // What they load by a computed path or build, though no import shows it.
  for (const file of ['src/video/videoFonts.ts', 'src/video/textChecks.js', 'player-host/package.json', 'player-host/src/main.tsx']) {
    const plan = planFor([file]);
    assert.equal(plan.catalog, true, file);
    assert.ok(plan.setupPlanned.includes(file), file);
  }
  // No header names it, so its plan is the smoke set alone: the critical journeys.
  const smoke = planFor(['scripts/gen-video-font-css.mjs']);
  assert.equal(smoke.mode, 'subset');
  assert.ok(smoke.specs.length > 0);
  for (const file of installs) {
    const plan = planFor([file]);
    assert.equal(plan.catalog, true, file);
    if (plan.mode !== 'full') for (const s of smoke.specs) assert.ok(plan.specs.includes(s), `${file} misses ${s}`);
  }
  // Past IGNORE (a spec header names it), and still the smoke set beside its own specs.
  assert.ok(planFor(['scripts/build-player-host.mjs']).setupPlanned.includes('scripts/build-player-host.mjs'));
});

// A `?raw` FILE PLANS ITS IMPORTER (#1138). The SVG runtime is ES5 that svg.ts reads `?raw` and
// inlines into every imported graphic, so a change to it alone must reach every spec svg.ts
// reaches; the traced map never sees a `?raw` module run, and a header cannot name a file not yet
// written. Every runtime file svg.ts reads is checked, so a new one is covered with no edit here.
test('a ?raw runtime file plans at least what its importer svg.ts plans', () => {
  const onDisk = specFilesOnDisk();
  const importer = planFor(['src/templates/importedDesign/svg.ts'], { specsOnDisk: onDisk });
  assert.equal(importer.mode, 'subset');
  const runtime = [...checkoutRawImporters()]
    .filter(([raw, by]) => raw.startsWith('src/templates/importedDesign/runtime/') && by.includes('src/templates/importedDesign/svg.ts'))
    .map(([raw]) => raw);
  for (const name of ['svgFit', 'svgFitBoot', 'svgGrowth', 'svgShapeShift']) assert.ok(runtime.includes(`src/templates/importedDesign/runtime/${name}.js`), name);
  for (const file of runtime) {
    const plan = planFor([file], { specsOnDisk: onDisk });
    assert.equal(plan.mode, 'subset', file);
    assert.deepEqual(plan.rawPlanned, [file]);
    for (const spec of importer.specs) assert.ok(plan.specs.includes(spec), `${file} misses ${spec}`);
    for (const spec of ['editor-fidelity-trim.spec.ts', 'import-svg-centred-title.spec.ts', 'import-svg-credits.spec.ts', 'svg-examples.spec.ts']) {
      assert.ok(plan.specs.includes(spec), `${file} plans ${spec}`);
    }
    assert.equal(plan.catalog, true);
  }
});

test('?raw edges resolve each importer, and a raw file no header names is mapped by them', () => {
  const edges = rawImportEdges(new Map([
    ['src/a/use.ts', "import src from './runtime/r.js?raw';\nimport other from '../shared/s.txt?raw';\nimport { x } from './x';\n// import old from './old.js?raw';\n"],
    ['src/b/also.ts', "import s from '../shared/s.txt?raw';\n"],
  ]));
  assert.deepEqual([...edges].sort(), [['src/a/runtime/r.js', ['src/a/use.ts']], ['src/shared/s.txt', ['src/a/use.ts', 'src/b/also.ts']]]);
  const coverage = [{ spec: 'use.spec.ts', test: (f) => f === 'src/a/use.ts' }, { spec: 'also.spec.ts', test: (f) => f === 'src/b/also.ts' }];
  const plan = planFor(['src/shared/s.txt'], { coverage, rawImporters: edges, critical: [] });
  assert.equal(plan.mode, 'subset');
  assert.deepEqual(plan.specs, ['also.spec.ts', 'use.spec.ts']);
  assert.deepEqual(plan.unmapped, []);
  assert.deepEqual(plan.rawPlanned, ['src/shared/s.txt']);
  // An importer that is itself a copy-only edit still runs its whole coverage for the raw change.
  const copyEdits = new Map([['src/a/use.ts', { kind: 'text', terms: ['nothing names this'] }]]);
  assert.deepEqual(planFor(['src/a/use.ts', 'src/a/runtime/r.js'], { coverage, rawImporters: edges, copyEdits, critical: [] }).specs, ['use.spec.ts']);
  assert.deepEqual(planFor(['src/a/use.ts'], { coverage, rawImporters: edges, copyEdits, critical: [] }).specs, [], 'without the raw change, the copy path stands');
});

// AN E2E HELPER RUNS THE SPECS THAT IMPORT IT (#994). #988 changed e2e/_ografParity.ts, the plan
// escalated, sprint focus collapsed the escalation to the focus set, and none of the helper's three
// importers ran - one of them a catalog spec, so the catalog gate was dropped too.
test('a changed e2e helper plans the specs that import it, in both modes, on the real repository', () => {
  const helpers = helperImporters();
  for (const sprintFocus of [false, true]) {
    const plan = planFor(['e2e/_ografParity.ts'], { sprintFocus, specsOnDisk: specFilesOnDisk(), helpers });
    assert.equal(plan.mode, 'subset', `sprintFocus ${sprintFocus}`);
    for (const spec of ['ograf-isolation.spec.ts', 'ograf-parity.spec.ts']) assert.ok(plan.specs.includes(spec), `${spec}, sprintFocus ${sprintFocus}`);
    assert.ok(plan.specs.length < 20, 'its importers, not the focus set');
    assert.equal(plan.catalog, true, 'e2e/catalog/ograf-parity.spec.ts imports it, so the catalog gate runs');
    assert.equal(plan.focusApplied, false);
    assert.deepEqual(plan.helperPlanned, ['e2e/_ografParity.ts']);
  }
  // A helper the Playwright configs load runs before every spec, so it still escalates.
  for (const [helper, why] of [
    ['e2e/_offline-guard.ts', 'the configs\' globalSetup'],
    ['e2e/_env-probe.ts', 'loaded by _offline-guard through /e2e/'],
    ['e2e/_trace.ts', 'the trace tsconfig maps every spec to it'],
  ]) {
    assert.equal(helpers.get(helper)?.suiteWide, true, why);
    assert.equal(planFor([helper], { helpers }).mode, 'full', why);
  }
});

test('a helper reaches its specs through other helpers, and an unreached helper escalates', () => {
  const sources = new Map([
    ['e2e/_leaf.ts', 'export const x = 1;'],
    ['e2e/_mid.ts', "import { x } from './_leaf';\nexport const y = x;"],
    ['e2e/direct.spec.ts', "import { x } from './_leaf.ts';"],
    ['e2e/through.spec.ts', 'import { y } from "./_mid";'],
    ['e2e/dynamic.spec.ts', "const m = await import('./_mid');"],
    ['e2e/catalog/bench.spec.ts', "import { y } from '../_mid';"],
    ['e2e/configured/live.spec.ts', "import { y } from '../_only-live';"],
    ['e2e/_only-live.ts', 'export const y = 2;'],
    ['e2e/_orphan.ts', 'export const z = 3;'],
    ['e2e/_guard.ts', "import { x } from './_loaded';"],
    ['e2e/_loaded.ts', "export const x = 1;"],
    ['e2e/uses-loaded.spec.ts', "import { x } from './_loaded';"],
    ['e2e/_bare.ts', 'export const b = 1;'],
    ['e2e/uses-bare.spec.ts', "import { b } from './_bare';"],
    ['e2e/_quoted.ts', 'export const q = 1;'],
    ['e2e/mentions.spec.ts', "// was: import { q } from './_quoted';\n * import { q } from './_quoted'"],
  ]);
  const helpers = helperReach(sources, ["globalSetup: './e2e/_guard.ts'", "import { b } from './e2e/_bare';"]);
  const leaf = planFor(['e2e/_leaf.ts'], { helpers, sprintFocus: true });
  assert.deepEqual(leaf.specs, ['direct.spec.ts', 'dynamic.spec.ts', 'through.spec.ts']);
  assert.equal(leaf.catalog, true, 'reached e2e/catalog/bench.spec.ts through _mid');
  assert.equal(leaf.mode, 'subset');
  const live = planFor(['e2e/_only-live.ts'], { helpers, configuredOnDisk: ['live.spec.ts'] });
  assert.equal(live.mode, 'none', 'only a configured spec imports it, and that suite runs in its own job');
  assert.equal(live.configured, true);
  assert.deepEqual(live.configuredSpecs, ['live.spec.ts'], 'ci06: the importing configured spec is named, not only flagged');
  assert.equal(planFor(['e2e/_orphan.ts'], { helpers }).mode, 'full', 'nothing imports it: run more, not less');
  assert.equal(planFor(['e2e/_loaded.ts'], { helpers }).mode, 'full', 'a config-loaded helper imports it');
  assert.equal(planFor(['e2e/_bare.ts'], { helpers }).mode, 'full', 'a config names it without its extension');
  assert.equal(planFor(['e2e/_quoted.ts'], { helpers }).mode, 'full', 'a comment quoting an import is not one');
  assert.equal(planFor(['e2e/_leaf.ts']).mode, 'full', 'with no helper map the old escalation stands');
});

// The public docs screenshots belong to the docs.html edge: regenerating one must plan the specs
// that load and cross-link it without widening a merely similar public path into that subset.
test('public docs screenshots plan the docs edge without matching similar paths', () => {
  const screenshot = planFor(['public/docs/svg-drop.png']);
  assert.equal(screenshot.mode, 'subset');
  assert.deepEqual(screenshot.specs, withCritical(['docs.spec.ts', 'landing.spec.ts']));
  assert.equal(screenshot.catalog, false);

  const page = planFor(['docs.html'], { readers: null });
  assert.equal(page.mode, 'subset');
  assert.deepEqual(page.specs, withCritical(['docs.spec.ts', 'landing.spec.ts', 'public-chrome-baseline.spec.ts']));

  const lookalike = 'public/docs.png';
  const guard = planFor([lookalike]);
  assert.equal(guard.mode, 'full');
  assert.deepEqual(guard.unmapped, [lookalike]);
});

// ── The merge-commit blind spot, pinned against a REAL merge ────────────────
//
// THE RULE: a run whose HEAD took `main` in must plan from the FORK POINT, so the plan covers
// both sides' changes. Otherwise the diff base is the pre-merge branch tip, the file list is
// only what MAIN brought in, and a branch whose own work was a catalog change gets
// `catalog: false` - the calibration gate skipped, and a green verdict that was earned by the
// run BEFORE the merge.
//
// It is not hypothetical: replaying the last 120 merge-of-main commits in this repository
// through `planFor` from both bases, 71 of them (59%) would have been planned differently - 17
// of those skipping the catalog gate the combined tree needed, and 8 skipping E2E entirely with
// `mode: none`. Local `--integration` always did the right thing; CI passed an explicit base,
// which used to switch integration off.
//
// The test drives the real CLI over a real git repository with a real merge, because the thing
// under test IS the base resolution - `planFor` cannot see it. The `--no-integration` half is
// the mutation: it reproduces the old behaviour and proves the guard has something to catch.
test('a merge commit plans from the fork point, so the catalog gate is not skipped', () => {
  const repo = mkdtempSync(join(tmpdir(), 'e2e-affected-merge-'));
  // stderr is swallowed on purpose: git narrates every checkout and every CRLF conversion, and
  // this test's output should be its assertions, not a second git log.
  const git = (...args) =>
    execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();
  const write = (rel, body) => {
    mkdirSync(dirname(join(repo, rel)), { recursive: true });
    writeFileSync(join(repo, rel), body);
  };
  const cli = fileURLToPath(new URL('./e2e-affected.mjs', import.meta.url));
  const plan = (...args) =>
    JSON.parse(execFileSync(process.execPath, [cli, ...args], { cwd: repo, encoding: 'utf8', windowsHide: true, env: CLI_ENV }));

  try {
    git('init', '-b', 'main');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'user.name', 'Test');
    git('config', 'commit.gpgsign', 'false');
    write('README.md', 'base\n');
    git('add', '-A');
    git('commit', '-m', 'base');

    // The branch's OWN work is the catalog change - the half a post-merge diff cannot see.
    git('checkout', '-b', 'feature');
    write('src/templates/competition/esp09.ts', 'export const esp09 = {};\n');
    git('add', '-A');
    git('commit', '-m', 'add a design');
    const branchTip = git('rev-parse', 'HEAD');

    // …and main moves on, touching something that maps nowhere near the catalog.
    git('checkout', 'main');
    write('src/landing/motion.ts', 'export const motion = {};\n');
    git('add', '-A');
    git('commit', '-m', 'landing motion');

    git('checkout', 'feature');
    git('merge', '--no-ff', '-m', 'Merge branch main into feature', 'main');

    // THE MUTATION: the old behaviour, reproduced by switching integration off. CI passed
    // `github.event.before` - the pre-merge branch tip - and got exactly this.
    const pushBase = plan('--json', '--no-integration', branchTip);
    assert.equal(pushBase.catalog, false, 'the mutation must reproduce the skipped catalog gate');
    assert.ok(
      !pushBase.specs.includes('catalog-baseline.spec.ts'),
      'the mutation must also lose the catalog specs, or this test proves nothing',
    );

    // THE GUARD: the same base, with integration asked for. The fork point is an ancestor of the
    // push base, so the plan can only grow.
    const forked = plan('--json', '--integration', branchTip);
    assert.equal(forked.catalog, true, 'the merged tree carries a catalog change - the gate must run');
    assert.ok(forked.specs.includes('catalog-baseline.spec.ts'));
    assert.ok(forked.specs.includes('landing.spec.ts'), "main's side of the merge must be covered too");
    assert.equal(forked.base, git('merge-base', branchTip, 'main'));

    // …and with no base at all, which is how a person runs it, the same answer.
    assert.equal(plan('--json', '--integration').catalog, true);

    // A branch that has merged nothing from main keeps the base it was given: `--integration`
    // must not silently rewrite an explicit ref when there is no merge to integrate.
    git('checkout', 'main');
    assert.equal(plan('--json', '--integration', 'HEAD~1').base, 'HEAD~1');

    // …AND A MERGE THAT IS ALREADY ON MAIN IS SOMEBODY ELSE'S INTEGRATION. Land the feature
    // branch, cut a fresh branch from the resulting merge commit, and change one harmless file:
    // the inherited merge must not drag that branch's plan back to a fork point from the work
    // that landed. Measured failing on run 32301201748 - a six-file push planned six shards
    // instead of three because `main`'s tip happened to be a merge commit.
    git('merge', '--no-ff', '-m', 'Merge branch feature into main', 'feature');
    const landed = git('rev-parse', 'HEAD');
    git('checkout', '-b', 'fresh');
    write('src/legal.css', '/* tweak */\n');
    git('add', '-A');
    git('commit', '-m', 'tweak the legal page');
    const fresh = plan('--json', '--integration', landed);
    assert.equal(fresh.base, landed, 'an inherited merge is not this branch\'s integration');
    const expected = splitByStore(withCritical(['legal.spec.ts', 'public-chrome-baseline.spec.ts']));
    assert.deepEqual(fresh.specs, expected.blocking);
    assert.deepEqual(fresh.quarantined, expected.quarantined);
    assert.equal(fresh.catalog, false);
  } finally {
    rmSync(repo, { recursive: true, force: true, maxRetries: 5 });
  }
});

// ── Shard sizing, pinned to what it is FOR ─────────────────────────────────
//
// THE RULE: the runner count follows measured minutes, not a file count. The old rule capped a
// subset at four shards however big it was, and under sprint focus plus the curated map a subset
// is routinely 70-100 of the 128 spec files - so 80% of the suite ran on 44% of the runners and
// finished later than the full suite beside it (run 32174589727: 103 specs, 58.3 min, 4 shards,
// 14.6 min per shard, against 7.4 min on the full run).
const FAKE_TABLE = { minutes: { 'a.spec.ts': 8, 'b.spec.ts': 4, 'c.spec.ts': 2, 'd.spec.ts': 1 } };
// A full plan's minutes come from the SUITE ON DISK, not from the table's keys, so a fake table
// needs a fake suite beside it - the third argument the real callers fill from `specFilesOnDisk`.
const FAKE_SUITE = ['a.spec.ts', 'b.spec.ts', 'c.spec.ts', 'd.spec.ts'];

test('shard count follows measured minutes, and the full plan uses fifteen runners', () => {
  // 15 measured minutes over the whole fake suite -> ceil(15 / 3) = 5.
  assert.equal(shardsFor({ mode: 'full', specs: [] }, FAKE_TABLE, FAKE_SUITE), 5);
  // A spec on disk the table has never measured counts as the MEDIAN (4 here), not as zero -
  // otherwise a stale table under-asks for runners exactly when it is least able to afford it.
  assert.equal(shardsFor({ mode: 'full', specs: [] }, FAKE_TABLE, [...FAKE_SUITE, 'new.spec.ts']), 7);
  // ...and an entry left behind by a deleted spec is not counted for work nobody will do.
  assert.equal(shardsFor({ mode: 'full', specs: [] }, FAKE_TABLE, ['a.spec.ts', 'b.spec.ts']), 4);
  // The real suite reaches the measured ceiling: at the slow-runner percentile, fourteen bins put
  // the heaviest at 17.7 minutes on the slowest runner measured, inside the three-minute margin
  // under the 20-minute cap; fifteen keep it out, at 16.6 (MAX_SHARDS says how that is scored).
  assert.equal(shardsFor({ mode: 'full', specs: [] }), 15);

  // A subset is sized by ITS OWN minutes, so a heavy plan gets more runners than a light one.
  assert.equal(shardsFor({ mode: 'subset', specs: ['a.spec.ts', 'b.spec.ts'] }, FAKE_TABLE), 4);
  assert.equal(shardsFor({ mode: 'subset', specs: ['d.spec.ts'] }, FAKE_TABLE), 1);
  // A plan too small to be worth splitting is not split: an extra runner costs about a minute
  // of setup, so below ~3 minutes of tests a second shard makes the answer arrive later.
  assert.equal(shardsFor({ mode: 'subset', specs: ['c.spec.ts'] }, FAKE_TABLE), 1);

  // The old cap is gone: a subset covering most of the suite gets most of the runners.
  const nearlyEverything = Object.keys(readTable().minutes).slice(0, 100);
  assert.ok(
    shardsFor({ mode: 'subset', specs: nearlyEverything }) > 4,
    'a subset worth more than four shards must be allowed to have them',
  );
});

test('shard count never leaves a plan with no runner, and never exceeds the ceiling', () => {
  assert.equal(shardsFor({ mode: 'none', specs: [] }, FAKE_TABLE), 1);
  assert.equal(shardsFor({ mode: 'subset', specs: [] }, FAKE_TABLE), 1);
  // Every entry unknown: each counts as the MEDIAN rather than as zero, or a plan made entirely
  // of brand-new spec files would ask for a single runner.
  const brandNew = ['new-1.spec.ts', 'new-2.spec.ts', 'new-3.spec.ts', 'new-4.spec.ts'];
  assert.ok(shardsFor({ mode: 'subset', specs: brandNew }, FAKE_TABLE) >= 2);
  // A table that has been deleted or emptied degrades to one shard rather than to a crash.
  assert.equal(shardsFor({ mode: 'full', specs: [] }, { minutes: {} }), 1);
  assert.ok(shardsFor({ mode: 'subset', specs: Object.keys(readTable().minutes) }) <= MAX_SHARDS);
});

// THE RULE: a shard is sized against the JOB CAP as well as against the throughput target, because
// the cap is what actually kills it. Run 33854844447 is the case: nine bins of 9.8 measured
// minutes, which the throughput target called comfortable, each behind a ten-minute install - two
// of them died at exactly 20 minutes and the whole run was recorded as cancelled.
test('the shard count answers the job cap too, not only the throughput target', () => {
  // 15 measured minutes with a normal per-job cost: the 3-minute throughput target asks for five
  // runners and the cap asks for one, so nothing changes.
  assert.equal(shardsFor({ mode: 'full', specs: [] }, FAKE_TABLE, FAKE_SUITE), 5);

  // The same suite with a per-job cost that eats most of the cap. A shard can now carry only a
  // minute of tests, so the cap - not the target - decides, and it asks for more runners.
  const expensive = { ...FAKE_TABLE, overhead: { jobMinutes: 16, testFactor: 1 } };
  assert.equal(budgetMinutes(expensive), 1);
  assert.equal(shardsFor({ mode: 'full', specs: [] }, expensive, FAKE_SUITE), MAX_SHARDS); // 15 bins wanted, capped

  // And the ceiling still holds however bad the reading gets: this function decides a runner
  // count, never which tests run, so it must not be able to ask for an unbounded matrix.
  const absurd = { ...FAKE_TABLE, overhead: { jobMinutes: 1000, testFactor: 1 } };
  assert.equal(shardsFor({ mode: 'full', specs: [] }, absurd, FAKE_SUITE), MAX_SHARDS);
});

test('the plan states the wall clock it expects, and says when that does not fit', () => {
  const suite = ['a.spec.ts', 'b.spec.ts', 'c.spec.ts', 'd.spec.ts'];
  // Four bins, one spec each: 8, 4, 2 and 1 measured minutes, plus one minute of job overhead at
  // a factor of one.
  const cheap = { ...FAKE_TABLE, overhead: { jobMinutes: 1, testFactor: 1 } };
  const bins = packShards(suite, 4, cheap);
  const predicted = bins.map((bin) => predictShardMinutes(bin.reduce((sum, s) => sum + cheap.minutes[s], 0), cheap));
  assert.deepEqual(predicted, [9, 5, 3, 2]);
  assert.equal(predicted.filter((m) => m > SHARD_CAP_MINUTES - SHARD_SAFETY_MINUTES).length, 0);

  // The same assignment behind a ten-minute install is the run that died: the heaviest bin is now
  // predicted at 18 minutes, inside the 20-minute cap but through the variance margin, which is
  // the point at which the plan has to say so rather than find out.
  const costly = { ...FAKE_TABLE, overhead: { jobMinutes: 10, testFactor: 1 } };
  const worst = predictShardMinutes(8, costly);
  assert.equal(worst, 18);
  assert.ok(worst > SHARD_CAP_MINUTES - SHARD_SAFETY_MINUTES);
});

// THE RULE: a component that lives outside every directory rule must name its own surfaces.
// `MotionPresetPicker.tsx` sits directly under src/components/, which no wide rule covers, so
// the specs whose headers name it are the whole of its coverage - and naming only its own
// spec is indistinguishable from naming the right set. On 2026-08-23 it was the former: the picker
// grew a direction-arrow row in the wizard Travel box's class and ux.spec.ts, which walks that
// step, went red on a shard nothing had planned.
// A rule naming a path that no longer exists used to be silent (the build now refuses a covers
// glob that matches no file): it matched nothing, the file fell through to the unmapped
// escalation, and the plan looked conservative rather than broken. That is
// what happened to the old timeline dock's five components when they moved into
// `src/components/timeline/` (deleted with the old code editor on 2026-10-17) - both rules kept
// naming `src/components/<Name>` and every timeline change ran the full suite to prove nothing.
// Pinned by DIRECTORY on the editor that replaced it, so the next move fails here instead of
// going quiet again.
test('the new editor\'s components are mapped at the directory they actually live in', () => {
  for (const file of [
    'src/components/editorFoundation/EditorFoundation.tsx',
    'src/components/editorFoundation/Inspector.tsx',
    'src/components/editorFoundation/commandAdapter.ts',
  ]) {
    const { mode, specs } = planFor([file]);
    assert.equal(mode, 'subset', `${file} is mapped, so it must not escalate to the full suite`);
    assert.ok(specs.length > 0, `${file} planned no specs at all`);
  }
  // The editor's own journeys, planned by a change to its shell.
  const { specs } = planFor(['src/components/editorFoundation/EditorFoundation.tsx']);
  for (const spec of ['editor-foundation.spec.ts', 'editor-keys.spec.ts', 'editor-steps.spec.ts']) {
    assert.ok(specs.includes(spec), `${spec} must be planned by an EditorFoundation change`);
  }
});

test('the universal motion picker plans the wizard steps that MOUNT it, not just its own spec', () => {
  const { mode, specs } = planFor(['src/components/MotionPresetPicker.tsx']);
  assert.equal(mode, 'subset', 'the picker is mapped, so it must not escalate to the full suite');
  for (const spec of ['motion-presets.spec.ts', 'ux.spec.ts', 'wizard-preview.spec.ts']) {
    assert.ok(specs.includes(spec), `${spec} renders the picker and must be planned by a picker change`);
  }
});

test('the Import-graphic folder plans the import road, and only the import road', () => {
  const road = [
    'import.spec.ts',
    'import-graphic.spec.ts',
    'import-prepare.spec.ts',
    'import-stretch.spec.ts',
    'import-canvas.spec.ts',
    'import-analysis.spec.ts',
    'import-svg.spec.ts',
    'import-svg-corpus.spec.ts',
    'import-svg-behaviour.spec.ts',
    // Not named after the road, but they drive it through the import entry and assert on testids
    // only these components render: the quiz and behaviour rows of MapSvgFieldsStep, the format
    // and raster warnings of ImportDesignStep, the font field of PlaceFieldsStep. The generic
    // wizard rule reached them until the lookahead took this folder out of it, so the narrowing
    // has to name them or it runs FEWER specs with no alarm.
    'student-rehearsal.spec.ts',
    'project-format.spec.ts',
    'google-fonts.spec.ts',
    // The jev-svg-import plan's row 6 journey (AC-20): its covers header names MapSvgFieldsStep.tsx
    // and draft.ts, because it proves the step's selection and the draft's same-artwork drop.
    'jev-svg-preparation.spec.ts',
  ];
  const { mode, specs } = planFor(['src/components/wizard/import/MapSvgFieldsStep.tsx']);
  assert.equal(mode, 'subset', 'the capability is mapped, so it must not escalate to the full suite');
  assert.deepEqual(specs, withCritical(road), 'a file under wizard/import/ plans exactly the import road, plus the critical journeys');

  // The narrowing is the point of the row, and it only holds while the generic wizard rule
  // SKIPS this folder: the rules are union'd, so without the negative lookahead the capability
  // would still pull the shell's 38. And it must stay one-way - a change to the shell or to
  // any other capability still runs the import road, because the shell mounts these steps and
  // the draft re-exports their state.
  const shell = planFor(['src/components/wizard/CreationWizard.tsx']);
  assert.ok(specs.length < shell.specs.length, 'a capability file must plan fewer specs than the shell');
  for (const spec of road) {
    assert.ok(shell.specs.includes(spec), `${spec} must still be planned by a shell change`);
  }
});

// ── The ARGUMENT gate ───────────────────────────────────────────────────────
//
// THE RULE: an argument this CLI does not recognise stops it, and never falls through to the
// plan. This was the most expensive fail-open in the repository. Unrecognised flags were
// dropped by a `startsWith('--')` filter and never looked at again, so a misspelt PLAN-ONLY
// flag left `listOnly` false and the command RAN: `--print` is not `--list`, and on 2026-08-30
// it spawned `npx playwright test` with no spec arguments - which is not "no tests", it is all
// 1179 of them - plus the 25-minute catalog gate, beside another session's live run on a
// RAM-bound laptop where one browser job per machine is the standing rule (AGENTS.md
// "Verifying changes" rule 3). Two sessions hit it within hours.
//
// `parseArgs` is pure and exported so the refusal is pinned without a git repo, a browser or a
// minute on the clock - the same reason `planFor` and `runPlan` are.

test('an unrecognised flag is refused, and the refusal names it', () => {
  const r = parseArgs(['--print']);
  assert.equal(r.ok, false);
  assert.equal(r.help, false);
  assert.match(r.message, /unrecognised flag: --print/);
  // The message has to be actionable, or the next person guesses again.
  assert.match(r.message, /--list/);
  assert.match(r.message, /--json/);
});

test('a single-dash argument is a flag, not a base ref', () => {
  // No git ref may begin with '-', so `-h` reaching `git diff` as a base was never anything but
  // a confusing crash. It is now a named refusal.
  for (const arg of ['-h', '-j', '-list']) {
    const r = parseArgs([arg]);
    assert.equal(r.ok, false, `${arg} must be refused`);
    assert.match(r.message, new RegExp(`unrecognised flag: ${arg}`));
  }
});

test('one bad flag among good ones still stops the run', () => {
  const r = parseArgs(['--json', '--print', '--focus']);
  assert.equal(r.ok, false, 'a valid --json must not excuse the flag beside it');
  assert.match(r.message, /--print/);
});

test('every unrecognised flag is named, not just the first', () => {
  const r = parseArgs(['--print', '--dry-run']);
  assert.equal(r.ok, false);
  assert.match(r.message, /--print/);
  assert.match(r.message, /--dry-run/);
});

test('a second base ref is refused rather than silently dropped', () => {
  // The old parser took the FIRST non-flag argument and ignored the rest, so correcting a ref
  // by typing another one planned from the ref you had just replaced.
  const r = parseArgs(['abc123', 'def456']);
  assert.equal(r.ok, false);
  assert.match(r.message, /at most one base ref/);
  assert.match(r.message, /abc123, def456/);
});

test('--help is a clean exit, not an error', () => {
  const r = parseArgs(['--help']);
  assert.equal(r.ok, false, 'help does not produce a plan');
  assert.equal(r.help, true, 'but it is not a failure either');
  assert.match(r.message, /usage: node scripts\/e2e-affected\.mjs/);
});

test('the accepted arguments parse into the plan inputs unchanged', () => {
  assert.deepEqual(parseArgs([]), { ok: true, flags: new Set(), base: undefined });
  const r = parseArgs(['--integration', '--focus', 'abc123']);
  assert.equal(r.ok, true);
  assert.equal(r.base, 'abc123');
  assert.deepEqual([...r.flags].sort(), ['--focus', '--integration']);
  // Order must not matter: CI writes the ref last, a person often writes it first.
  assert.deepEqual(parseArgs(['abc123', '--json']).flags, new Set(['--json']));
  assert.equal(parseArgs(['abc123', '--json']).base, 'abc123');
});

// THE RULE THAT KEEPS THE GATE FROM TURNING RED: every flag a REAL caller passes must be in the
// accepted set. A fail-open bug traded for a broken CI step is not an improvement, and the
// callers are the only authority on what is legitimate - so they are read here, not remembered.
// Covers package.json's scripts and the CI workflow; a new caller that invents a flag fails
// here rather than on `main`.
test('every flag the real callers pass is accepted', () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const seen = new Set();
  for (const rel of ['package.json', '.github/workflows/ci.yml']) {
    const text = readFileSync(join(root, rel), 'utf8');
    // Each invocation, up to the end of its command: flags only ever follow the script name.
    for (const m of text.matchAll(/e2e-affected\.mjs([^"'\n)]*)/g)) {
      for (const flag of m[1].match(/(?:^|\s)--?[a-z][\w-]*/g) ?? []) seen.add(flag.trim());
    }
  }
  assert.ok(seen.size > 0, 'found no invocations at all - the scan regex has gone stale');
  for (const flag of seen) {
    const r = parseArgs([flag]);
    assert.equal(r.ok || r.help, true, `${flag} is passed by a real caller but the CLI refuses it`);
  }
  // The flags in use when this rule was written, so a caller LOSING one is visible too.
  for (const flag of ['--json', '--all', '--integration', '--focus']) {
    assert.ok(seen.has(flag), `${flag} is no longer passed by any caller - has a caller changed?`);
  }
});

// THE PACKER. Since 2026-09-04 CI hands each runner an explicit spec-file list instead of letting
// Playwright split the plan by test count (ci.yml's `strategy` comment carries the measurement:
// a 1.66x spread across nine shards, four of thirty main runs killed at the 20-minute cap).
//
// That trade buys balance and costs a safety property. Under `--shard=i/n` a wrong duration only
// ever cost wall clock, because Playwright divided the union of the whole plan; under an explicit
// assignment, a spec that falls out of the lists is a spec NOBODY RUNS. Everything below exists to
// make that failure impossible to ship quietly rather than merely unlikely.
const PACK_TABLE = { minutes: { 'a.spec.ts': 6, 'b.spec.ts': 3, 'c.spec.ts': 3, 'd.spec.ts': 2, 'e.spec.ts': 2 } };

test('packing divides the input and never loses or repeats a spec', () => {
  const specs = Object.keys(PACK_TABLE.minutes);
  for (const n of [1, 2, 3, 4, 5]) {
    const bins = packShards(specs, n, PACK_TABLE);
    const flat = bins.flat();
    assert.equal(flat.length, specs.length, `${n} bins: wrong total`);
    assert.deepEqual([...flat].sort(), [...specs].sort(), `${n} bins: membership changed`);
    assert.equal(new Set(flat).size, flat.length, `${n} bins: a spec was assigned twice`);
  }
});

test('every bin has work, so no runner is ever handed an empty filter', () => {
  // An empty argument list is not "no tests" to Playwright, it is EVERY test - so more shards
  // than specs must collapse to fewer bins rather than produce one that runs the whole suite.
  const bins = packShards(['a.spec.ts', 'b.spec.ts'], 9, PACK_TABLE);
  assert.equal(bins.length, 2);
  for (const bin of bins) assert.ok(bin.length > 0);
  assert.deepEqual(packShards([], 9, PACK_TABLE), []);
});

test('packing balances by measured minutes, not by file count', () => {
  // 16 minutes over 4 bins. The point is that the MINUTES come out even and the 6-minute spec,
  // which no split can divide, ends up alone rather than stacked on top of another file.
  const bins = packShards(Object.keys(PACK_TABLE.minutes), 4, PACK_TABLE);
  const totals = bins.map((b) => b.reduce((sum, s) => sum + PACK_TABLE.minutes[s], 0));
  assert.equal(Math.max(...totals), 6, 'the heaviest bin should be the single 6-minute spec');
  assert.equal(totals.reduce((a, b) => a + b, 0), 16);
});

test('a spec the table has never measured is packed, not dropped', () => {
  // The hazard ci.yml refused bin-packing over for three weeks. An unmeasured spec counts as the
  // median - the same convention `shardsFor` uses - and must still reach a runner.
  const specs = [...Object.keys(PACK_TABLE.minutes), 'brand-new.spec.ts'];
  const bins = packShards(specs, 3, PACK_TABLE);
  assert.ok(bins.flat().includes('brand-new.spec.ts'));
  assert.equal(bins.flat().length, specs.length);
});

test('the whole suite on disk packs into nine bins with every file assigned once', () => {
  // Against the REAL table and the REAL directory, which is what CI does. This is the test that
  // fails if a spec file is added while the packer or the table reader is broken.
  const suite = specFilesOnDisk();
  const bins = packShards(suite, MAX_SHARDS, readTable());
  assert.equal(bins.length, MAX_SHARDS);
  assert.deepEqual([...bins.flat()].sort(), [...suite].sort());
});

// PLAYWRIGHT'S POSITIONAL ARGS ARE REGEXES over the whole file path, not file names. Five spec
// files in e2e/ are substrings of others (control, format, import, project, and their longer
// partners), so an unanchored filter would put the same file on two shards.
test('a spec filter matches its own file and not a longer name containing it', () => {
  const re = new RegExp(specFilterArg('control.spec.ts'));
  assert.ok(re.test('/home/runner/work/repo/e2e/control.spec.ts'), 'POSIX path');
  assert.ok(re.test('C:\\repo\\e2e\\control.spec.ts'), 'Windows path');
  assert.ok(!re.test('/home/runner/work/repo/e2e/ai-more-control.spec.ts'));
  assert.ok(!re.test('/home/runner/work/repo/e2e/hosted-control.spec.ts'));
  // The dot is a metacharacter until it is escaped, so `aXspec.ts` must not match `a.spec.ts`.
  assert.ok(!new RegExp(specFilterArg('a.spec.ts')).test('/e2e/aXspec.ts'));
});

test('no two spec files on disk share a filter', () => {
  // The whole assignment rests on each filter selecting exactly one file, so assert it across the
  // real suite rather than against the five collisions that happen to exist today.
  const suite = specFilesOnDisk();
  for (const spec of suite) {
    const re = new RegExp(specFilterArg(spec));
    const hits = suite.filter((other) => re.test(`/e2e/${other}`));
    assert.deepEqual(hits, [spec], `${specFilterArg(spec)} selects ${hits.join(', ')}`);
  }
});

// ── THE BASE RESOLVERS, ASKED OF A NAMED REPOSITORY ─────────────────────────────────────────
//
// `branchBase`, `headIsMainMerge` and `integrationBase` were local to this file's own CLI until
// 2026-09-04, when `scripts/catalog-affected.mjs` came to need the identical answer: after a
// branch takes main in, its merge-base with main IS main's tip, so the pre-land CATALOG gate was
// planning only the branch's own designs and everything main had brought was invisible to it.
// The failure is the silent one - naming too FEW designs measures a smaller slice and nothing
// goes red - which is why the fix is a shared implementation rather than a second copy.
//
// They take a `cwd` for the same reason `changedFilesSince` does: catalog-affected pins every
// git call to the repository root rather than to wherever the process was started, and a base
// resolved in one repository and diffed in another is a crash, not a smaller answer. That
// parameter is also what lets this test drive them over a REAL repository with a REAL merge,
// which is the only way to test base resolution at all.
test('the base resolvers answer for the repository they are given, before and after a merge', () => {
  const repo = mkdtempSync(join(tmpdir(), 'e2e-affected-base-'));
  // stderr swallowed on purpose: git narrates every checkout, and this test's output should be
  // its assertions rather than a second git log.
  const git = (...args) =>
    execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();
  const write = (rel, text) => {
    mkdirSync(dirname(join(repo, rel)), { recursive: true });
    writeFileSync(join(repo, rel), text);
  };

  try {
    git('init', '-b', 'main');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'user.name', 'Test');
    git('config', 'commit.gpgsign', 'false');
    write('README.md', 'base\n');
    git('add', '-A');
    git('commit', '-m', 'base');
    const forkPoint = git('rev-parse', 'HEAD');

    git('checkout', '-b', 'feature');
    write('docs/NOTES.md', 'notes\n');
    git('add', '-A');
    git('commit', '-m', 'a doc');

    // BEFORE the merge: the branch base IS the fork point, and there is no integration to do.
    assert.equal(headIsMainMerge(repo), false);
    assert.equal(integrationBase(repo), null);
    assert.equal(branchBase(repo), forkPoint);

    git('checkout', 'main');
    write('src/model/fonts.ts', 'export const FONTS = [];\n');
    git('add', '-A');
    git('commit', '-m', 'a font');
    const mainTip = git('rev-parse', 'HEAD');

    git('checkout', 'feature');
    git('merge', '--no-ff', '-m', 'Merge branch main into feature', 'main');

    // AFTER it: the ordinary base has collapsed onto main's tip, which is exactly the blindness
    // - everything main brought is now "already in the base" and invisible to a plan built on it.
    assert.equal(branchBase(repo), mainTip, 'the mutation: the ordinary base is main itself');
    // The fork point is what restores both sides, and it is an ANCESTOR of that base, so a plan
    // built on it can only grow.
    assert.equal(headIsMainMerge(repo), true);
    assert.equal(integrationBase(repo), forkPoint);
    assert.ok(changedFilesSince(forkPoint, repo).includes('src/model/fonts.ts'));
    assert.ok(!changedFilesSince(mainTip, repo).includes('src/model/fonts.ts'));
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

// A STALE LOCAL MAIN. The merge queue moves `origin/main` and nothing moves the local ref, so a
// branch cut from a fresh `origin/main` in a checkout whose `main` is behind used to diff from the
// stale ref and be charged with everything that landed in between - on 2026-09-15 a seven-file
// branch was planned as the whole suite. The two refs have to DISAGREE for a test to see this.
test('a stale local main plans only the changed specs, whichever main ref is fresh', () => {
  const repo = mkdtempSync(join(tmpdir(), 'e2e-affected-stale-'));
  const git = (...args) =>
    execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();
  const write = (rel, text) => {
    mkdirSync(dirname(join(repo, rel)), { recursive: true });
    writeFileSync(join(repo, rel), text);
  };
  const plan = () => planFor(changedFilesSince(branchBase(repo), repo));

  try {
    git('init', '-b', 'main');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'user.name', 'Test');
    git('config', 'commit.gpgsign', 'false');
    write('README.md', 'base\n');
    git('add', '-A');
    git('commit', '-m', 'base');
    const stale = git('rev-parse', 'HEAD');

    // Another branch lands: a change that alone would escalate to the whole suite.
    write('package.json', '{}\n');
    git('add', '-A');
    git('commit', '-m', 'someone else landed');
    const fresh = git('rev-parse', 'HEAD');

    // This branch, cut from the fresh tip, changes one spec.
    git('checkout', '-b', 'feature');
    write('e2e/wizard-preview.spec.ts', '// changed\n');
    git('add', '-A');
    git('commit', '-m', 'one spec');

    // The fixture's precondition: what the old base produced.
    assert.equal(planFor(changedFilesSince(stale, repo)).mode, 'full');

    // Local `main` stale, `origin/main` fresh: the worktree case the merge queue makes.
    git('update-ref', 'refs/heads/main', stale);
    git('update-ref', 'refs/remotes/origin/main', fresh);
    assert.equal(branchBase(repo), fresh);
    const planned = plan();
    assert.equal(planned.mode, 'subset');
    assert.deepEqual(planned.specs, ['wizard-preview.spec.ts']);

    // The other way round: pulled but not fetched.
    git('update-ref', 'refs/heads/main', fresh);
    git('update-ref', 'refs/remotes/origin/main', stale);
    assert.equal(branchBase(repo), fresh);
    assert.equal(plan().mode, 'subset');

    // And with no local `main` at all, the CI checkout.
    git('update-ref', '-d', 'refs/heads/main');
    git('update-ref', 'refs/remotes/origin/main', fresh);
    assert.equal(branchBase(repo), fresh);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

// THE QUARANTINE SPLIT. What the shards get and what quarantine.yml gets are one input divided;
// a quarantined spec the plan never selected is nobody's business; and a quarantined spec the
// change itself edits stays blocking, because that edit is the fix and must not land untested.
import { effectivePlan, splitQuarantined } from './e2e-affected.mjs';
import { quarantinedSpecs, readStore as readQuarantine } from './e2e-quarantine.mjs';
import { planIdentity } from './e2e-spec-names.mjs';

test('quarantined specs leave the blocking list and are reported as e2e/ paths', () => {
  const split = splitQuarantined(['a.spec.ts', 'b.spec.ts', 'c.spec.ts'], ['e2e/b.spec.ts', 'e2e/zzz.spec.ts']);
  assert.deepEqual(split, { blocking: ['a.spec.ts', 'c.spec.ts'], quarantined: ['e2e/b.spec.ts'] });
  assert.deepEqual(splitQuarantined(['a.spec.ts'], []), { blocking: ['a.spec.ts'], quarantined: [] });
  assert.deepEqual(splitQuarantined([], ['e2e/a.spec.ts']), { blocking: [], quarantined: [] });
});

test('a quarantined spec the change edits stays in the blocking plan', () => {
  const split = splitQuarantined(['a.spec.ts', 'b.spec.ts'], ['e2e/a.spec.ts', 'e2e/b.spec.ts'], { changed: ['e2e/b.spec.ts', 'src/x.ts'] });
  assert.deepEqual(split, { blocking: ['b.spec.ts'], quarantined: ['e2e/a.spec.ts'] });
});

test('an emptied blocking list downgrades the mode, so Playwright is never handed an empty list', () => {
  assert.deepEqual(effectivePlan({ mode: 'subset', blocking: [] }), { mode: 'none', specs: [] });
  assert.deepEqual(effectivePlan({ mode: 'full', blocking: [] }), { mode: 'none', specs: [] });
  assert.deepEqual(effectivePlan({ mode: 'subset', blocking: ['a.spec.ts'] }), { mode: 'subset', specs: ['a.spec.ts'] });
  assert.deepEqual(effectivePlan({ mode: 'none', blocking: [] }), { mode: 'none', specs: [] });
});

test('a nested .gitattributes plans nothing, and the root one still runs everything', () => {
  // Phase 2b writes a `.gitattributes` into every migrated area (scripts/compile-contracts.mjs):
  // a merge driver and an end-of-line rule, neither of which reaches the browser. Left unignored,
  // each of the hundred-odd migration rows would run its area's whole spec map for two lines of
  // git metadata - `src/templates/versus/.gitattributes` alone planned 46 specs plus the catalog.
  assert.equal(planFor(['src/templates/versus/.gitattributes']).mode, 'none');
  assert.equal(planFor(['src/templates/versus/AGENTS.md', 'src/templates/versus/.gitattributes']).mode, 'none');
  // The ROOT one is a different file doing a different job - it carries the eol rules for every
  // generated artefact in the repository - and it keeps escalating.
  assert.equal(planFor(['.gitattributes']).mode, 'full');
  // And ignoring the metadata must not have ignored the code beside it.
  assert.equal(planFor(['src/templates/versus/vs01.ts']).mode, 'subset');
});

// ── The spec headers: what each spec covers, declared in the spec ──────────
//
// THE RULE: adding or re-mapping a spec touches no shared file. Each spec's leading comment block
// says which source it covers (`// covers:`, scripts/e2e-lists.mjs), and the planner builds its
// map from those headers. Until 2026-09-27 the map was one hand-kept list that 40 of 344 landings
// had to edit (2026-09-06 to 2026-09-27), second only to the generated rule index.
import {
  CONFIGURED_COVERAGE,
  CONFIGURED_HEADERS,
  COVERAGE,
  CRITICAL,
  FOCUS,
  SPEC_HEADERS,
  auditSpecHeaders,
  coverageOf,
  globToRegExp,
  parseSpecHeader,
  readSpecHeaders,
} from './e2e-lists.mjs';
import { CENTRAL, criticalCost, isProductFile } from './e2e-affected.mjs';
import { repositoryFiles } from './gates.mjs';

const covered = (text, file) => parseSpecHeader(text).covers.some((line) => line.test(file));

test('a glob stays inside a segment with *, crosses them with **, and matches dotfiles', () => {
  assert.ok(globToRegExp('src/ai/**').test('src/ai/pro/deep/x.ts'));
  assert.ok(!globToRegExp('src/ai/**').test('src/aix/y.ts'));
  assert.ok(globToRegExp('src/control/receiverScript*').test('src/control/receiverScript.ts'));
  assert.ok(!globToRegExp('src/control/receiver*').test('src/control/receiver/x.ts'), '* must not cross a slash');
  assert.ok(globToRegExp('src/{a,b/c}/**').test('src/b/c/d.ts'));
  assert.ok(globToRegExp('src/{a,b/{c,d}}.ts').test('src/b/d.ts'), 'braces nest');
  assert.ok(globToRegExp('src/templates/scoreboards/sb2[678].ts').test('src/templates/scoreboards/sb27.ts'));
  assert.ok(!globToRegExp('src/templates/scoreboards/sb2[678].ts').test('src/templates/scoreboards/sb29.ts'));
  assert.ok(globToRegExp('cli/**').test('cli/.eslintrc'), 'a dotfile is an ordinary name');
  assert.ok(globToRegExp('src/**/x.ts').test('src/x.ts'), 'a/**/b includes a/b');
  assert.ok(globToRegExp('api/ai/?...path?.ts').test('api/ai/[...path].ts'));
  assert.ok(!globToRegExp('legal.css').test('legalxcss'), 'a dot is literal');
  assert.ok(globToRegExp('sb2[!9].ts').test('sb27.ts'), '[!x] is a negated class, as in every glob');
  assert.ok(!globToRegExp('sb2[!9].ts').test('sb29.ts'));
  assert.throws(() => globToRegExp('a[/]b'), /slash in a \[class\]/);
});

test('a header declares covers over several lines, with globs, braces and per-line exclusions', () => {
  const text = [
    '// A spec about the wizard.',
    '// covers: src/components/wizard/**, !src/components/wizard/import/**',
    '// Prose between declarations is fine.',
    '// covers: src/components/wizard/import/MapSvgFieldsStep.tsx, src/templates/{kit,packs}.ts',
    '// focus',
    '',
    "import { test } from '@playwright/test';",
    '// covers: src/never/** - a declaration below the code is prose, not a header',
  ].join('\n');
  const header = parseSpecHeader(text, 'e2e/x.spec.ts');
  assert.equal(header.covers.length, 2);
  assert.equal(header.focus, true);
  assert.equal(header.none, null);
  assert.ok(covered(text, 'src/components/wizard/steps/EntryStep.tsx'));
  assert.ok(!covered(text, 'src/components/wizard/import/PlaceFieldsStep.tsx'), 'the exclusion holds on its own line');
  assert.ok(covered(text, 'src/components/wizard/import/MapSvgFieldsStep.tsx'), '...and only there: another line may cover the excluded folder');
  assert.ok(covered(text, 'src/templates/packs.ts'), 'a comma inside braces belongs to the glob');
  assert.ok(!covered(text, 'src/never/x.ts'));
  // Prose that merely starts with a keyword is not a declaration.
  assert.deepEqual(parseSpecHeader('// covers the viewport, and FOCUS list work\n// Focus off the fields\ncode();').covers, []);
  // `none` with a reason is an explicit, honest "no source selects this spec".
  const none = parseSpecHeader('// covers: none - its subject, PreviewFrame, is CORE\ncode();');
  assert.equal(none.none, 'its subject, PreviewFrame, is CORE');
  assert.deepEqual(none.covers, []);
});

test('a malformed header is refused, and the refusal names the file and the line', () => {
  for (const [text, why] of [
    ['// cover: src/ai/**', /write `\/\/ covers: <glob>, <glob>`/],
    ['// covers src/ai/**', /write `\/\/ covers: <glob>, <glob>`/],
    ['// Covers: src/ai/**', /write `\/\/ covers: <glob>, <glob>`/],
    ['// covers:', /an empty glob/],
    ['// covers: src/ai/**,', /an empty glob/],
    ['// covers: src/{ai,video/**', /leaves a brace open/],
    ['// covers: src\\ai\\**', /backslash/],
    ['// covers: /src/ai/**', /not repo-relative/],
    ['// covers: !src/ai/**', /exclusions alone covers nothing/],
    ['// covers: none', /needs a reason/],
    ['// covers: none - later', /needs a reason/],
    ['// focus: yes', /focus flag/],
    ['// FOCUS', /focus flag/],
    ['// focus - it is a sprint surface', /focus flag/],
    ['/// covers src/ai/**', /write `\/\/ covers: <glob>, <glob>`/],
  ]) {
    assert.throws(() => parseSpecHeader(`// A spec.\n${text}\ncode();`, 'e2e/broken.spec.ts'), (error) => {
      assert.match(error.message, /^e2e\/broken\.spec\.ts:2: malformed spec header/, `${text} must be refused by file and line`);
      assert.match(error.message, why, `${text}: ${error.message}`);
      return true;
    });
  }
  assert.throws(() => parseSpecHeader('// covers: none - its subject is CORE, so nothing\n// covers: src/ai/**\ncode();', 'e2e/both.spec.ts'), /e2e\/both\.spec\.ts: .*keep one/);
  // A covers list wrapped onto the next line would read as prose and cover less, silently.
  assert.throws(
    () => parseSpecHeader('// covers: src/ai/**, src/video/**\n// src/render/**, player-host/**\ncode();', 'e2e/wrapped.spec.ts'),
    /e2e\/wrapped\.spec\.ts:2: malformed spec header - a wrapped covers list/,
  );
  // ...while prose after a covers line, and a second covers line, are fine.
  assert.equal(parseSpecHeader('// covers: src/ai/**\n// The AI road, see docs/AI.md.\n// covers: src/video/**\ncode();').covers.length, 2);
});

// THE BUILD'S REFUSALS, each driven with a fixture so the rule is pinned without the repository.
test('the build refuses a spec with no covers, a glob that matches nothing and a central rule naming a ghost', () => {
  const headers = new Map([
    ['mapped.spec.ts', parseSpecHeader('// covers: src/a/**, !src/a/skip/**\n')],
    ['honest.spec.ts', parseSpecHeader('// covers: none - its subject is CORE, so the full suite runs it\n')],
    ['central.spec.ts', parseSpecHeader('code();')],
  ]);
  const files = ['src/a/x.ts', 'src/a/skip/y.ts'];
  const specsOnDisk = ['mapped.spec.ts', 'honest.spec.ts', 'central.spec.ts'];
  const central = [[/^src\/c\//, ['central.spec.ts']]];
  assert.deepEqual(auditSpecHeaders({ headers, files, specsOnDisk, central }), [], 'a sound fixture has nothing to say');

  // 1. A spec in neither a header nor a central rule.
  headers.set('orphan.spec.ts', parseSpecHeader("import x from 'y';"));
  let problems = auditSpecHeaders({ headers, files, specsOnDisk: [...specsOnDisk, 'orphan.spec.ts'], central });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^e2e\/orphan\.spec\.ts declares no `\/\/ covers:`/);
  headers.delete('orphan.spec.ts');

  // 2. A glob - or an exclusion - that matches no file in the repository.
  headers.set('stale.spec.ts', parseSpecHeader('// covers: src/moved/**, !src/a/gone/**\n'));
  problems = auditSpecHeaders({ headers, files, specsOnDisk: [...specsOnDisk, 'stale.spec.ts'], central });
  assert.deepEqual(problems, [
    'e2e/stale.spec.ts covers `src/moved/**`, which matches no file in the repository',
    'e2e/stale.spec.ts covers `!src/a/gone/**`, which matches no file in the repository',
  ]);
  headers.delete('stale.spec.ts');
  // ...and an exclusion that removes nothing its own line includes is refused too: it matches a
  // file, so it looks meaningful, and it is not.
  headers.set('idle.spec.ts', parseSpecHeader('// covers: src/a/x.ts, !src/a/skip/**\n'));
  problems = auditSpecHeaders({ headers, files, specsOnDisk: [...specsOnDisk, 'idle.spec.ts'], central });
  assert.deepEqual(problems, ['e2e/idle.spec.ts excludes `!src/a/skip/**`, which removes no file its own covers line includes']);
  headers.delete('idle.spec.ts');
  // ...the configured suite's headers are held to the same rule.
  const configured = new Map([['live.spec.ts', parseSpecHeader('// covers: src/nowhere.ts\n')]]);
  assert.deepEqual(auditSpecHeaders({ headers, configured, files, specsOnDisk, central }), [
    'e2e/configured/live.spec.ts covers `src/nowhere.ts`, which matches no file in the repository',
  ]);
  // ...and a configured spec with no header at all is refused (ci06: the selected PR job plans
  // configured specs from their headers alone), while `none - <why>` is accepted.
  const bare = new Map([['silent.spec.ts', parseSpecHeader("import x from 'y';")], ['honest.spec.ts', parseSpecHeader('// covers: none - needs hardware no runner has\n')]]);
  assert.deepEqual(auditSpecHeaders({ headers, configured: bare, files, specsOnDisk, central }), [
    'e2e/configured/silent.spec.ts declares no `// covers:` - name the source it covers, or say `// covers: none - <why>`',
  ]);

  // 3. A central rule naming a spec that does not exist.
  problems = auditSpecHeaders({ headers, files, specsOnDisk, central: [...central, [/^src\/d\//, ['renamed-away.spec.ts']]] });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /names renamed-away\.spec\.ts, which is not a spec in e2e\//);
});

// The same three refusals over the REAL repository: this is the line that makes `npm run build`
// go red when a spec lands without a covers header, a glob goes stale, or a central rule names a
// spec that is gone. It closed https://github.com/NoaCG/NoaCG-Studio/blob/c04a559267144447c33564a3b0fac126a32189fa/docs/backlog/unmapped-spec-never-runs-on-its-gate.md.
test('every spec header in the repository passes the refusals', () => {
  const problems = auditSpecHeaders({
    headers: SPEC_HEADERS,
    configured: CONFIGURED_HEADERS,
    files: repositoryFiles(),
    specsOnDisk: specFilesOnDisk(),
    central: CENTRAL,
  });
  assert.deepEqual(problems, [], `the spec headers need fixing:\n  ${problems.join('\n  ')}`);
  assert.equal(SPEC_HEADERS.size, specFilesOnDisk().length, 'every spec on disk has had its header read');
  assert.ok(FOCUS.length >= 50, `the focus set comes from \`// focus\` headers - found ${FOCUS.length}`);
  assert.ok(CONFIGURED_COVERAGE.length > 2, "the configured selection comes from the configured specs' headers");
});

// THE SAFE DIRECTION, pinned: a source file no spec covers still escalates to the full suite
// (the shared-change set, the planner's default escalation), and says which file did it.
test('a source file no spec covers escalates to the full suite, exactly as before headers', () => {
  for (const file of ['src/components/useIsMobile.ts', 'src/brand-new-area/thing.ts']) {
    const plan = planFor([file]);
    assert.equal(plan.mode, 'full', `${file} is covered by no header and must escalate`);
    assert.deepEqual(plan.unmapped, [file]);
    assert.equal(plan.catalog, true, 'a full escalation assumes the catalog could move too');
    const focused = planFor([file], { sprintFocus: true });
    assert.equal(focused.mode, 'subset');
    assert.ok(focused.focusApplied);
    assert.deepEqual(focused.specs, [...FOCUS].sort());
  }
  // A path a CENTRAL rule knows plans nothing, rather than escalating.
  assert.equal(planFor(['cli/src/index.ts']).mode, 'none');
  assert.deepEqual(planFor(['cli/src/index.ts']).unmapped, []);
});

// cicd-followup cf14 (#1862): paths no offline or catalog spec can observe stop escalating to the
// shared-change set and the catalog gate. Before, each was unmapped: 79 specs and the gate.
test('cf14: the mapped #1862 paths never escalate or raise the catalog gate', () => {
  const quiet = [
    'companion-module/src/feedbacks.ts', 'companion-module/package.json', 'companion-module/yarn.lock',
    'benchmarks/harness/ladder/L2/baseline/cells/x/cell.json',
    'e2e/endurance/election-endurance.ts', 'playwright.endurance.config.ts',
    'e2e/instruments/press-latency.ts', 'playwright.instrument.config.ts',
    'e2e/walkthroughs/control-walkthroughs.ts', 'e2e/walkthroughs/walkthrough.config.ts',
  ];
  for (const file of quiet) {
    const plan = planFor([file], { sprintFocus: true });
    assert.deepEqual(plan.unmapped, [], file);
    assert.equal(plan.focusApplied, false, `${file} no longer escalates`);
    assert.equal(plan.catalog, false, `${file} cannot move a catalog measurement`);
  }
  // A Companion change is a product change, so the critical journeys still run for it (cf12).
  assert.equal(planFor(['companion-module/src/feedbacks.ts'], { sprintFocus: true }).mode, 'subset');
  // A spec or test file in those suite folders would be collected by the offline config: it still escalates.
  for (const file of ['e2e/instruments/new.spec.ts', 'e2e/endurance/new.spec.ts', 'e2e/walkthroughs/new.spec.ts', 'e2e/instruments/new.test.ts', 'e2e/endurance/new.test.mts']) assert.deepEqual(planFor([file]).unmapped, [file], file);
});

// NoaCG Creator has its own test, required by ci.yml (scripts/ci-creator.test.mjs), and nothing of
// Studio's suite can observe it.
test('a change in creator/ alone plans no spec, and never hides what stands beside it', () => {
  for (const file of ['creator/src/session.mjs', 'creator/app/ui/ui.mjs', 'creator/package.json', 'creator/package-lock.json', 'creator/test/window.mjs']) {
    const plan = planFor([file], { sprintFocus: true });
    assert.equal(plan.mode, 'none', file);
    assert.deepEqual(plan.unmapped, [], file);
    assert.equal(plan.catalog, false, file);
    assert.equal(isProductFile(file), false, file);
  }
  // Beside it, a file of Studio plans what it plans alone, and one that nobody knows escalates.
  for (const file of ['src/control/controlModel.ts', 'src/store/useStore.ts', 'cli/src/index.ts', 'something-new/file.ts', 'creator.ts', 'src/creator/x.ts']) {
    const alone = planFor([file], { sprintFocus: true });
    const beside = planFor([file, 'creator/src/session.mjs'], { sprintFocus: true });
    assert.deepEqual([beside.mode, beside.specs, beside.unmapped, beside.focusApplied, beside.catalog], [alone.mode, alone.specs, alone.unmapped, alone.focusApplied, alone.catalog], file);
  }
  assert.deepEqual(planFor(['something-new/file.ts', 'creator/src/session.mjs']).unmapped, ['something-new/file.ts']);
  assert.equal(planFor(['something-new/file.ts', 'creator/src/session.mjs']).mode, 'full');
});

// THE OTHER DIRECTION, pinned beside it: every kind of change that can move a design still raises
// the gate, alone and beside a #1862 path. The catalog reach is asked before CENTRAL, so the corpus
// fixture the catalog's ograf-parity spec reads, and the control code the OGraf target imports, stay in.
test('cf14: every change that can move a design still raises the catalog gate', () => {
  const moving = [
    'src/templates/catalog.ts', 'src/blocks/text.ts', 'src/assets/svgImport.ts', 'public/fonts/inter.woff2',
    'src/model/fonts.ts', 'src/validation/runtimeBench.ts', 'src/export/targets/ograf.ts', 'packs/basics/parts/list.js', 'public/packs/basics/list.noacgpack.json',
    'src/control/hostedControl.ts', 'src/preview/composeDocument.ts', 'e2e/fixtures/svg-corpus/x.svg',
    'e2e/catalog/catalog-bench.spec.ts', 'playwright.catalog.config.ts', 'package.json',
  ];
  for (const file of moving) {
    assert.equal(planFor([file], { sprintFocus: true }).catalog, true, file);
    assert.equal(planFor([file, 'companion-module/src/feedbacks.ts'], { sprintFocus: true }).catalog, true, `${file} beside a #1862 path`);
  }
});

// ci05: the header that names spaceKey.ts adds its spec and can no longer cancel the escalation the
// CENTRAL comment documents. Before, it planned one spec unless the traced map happened to list it
// as broad; `traced: null` is that case.
test('shortcut guard changes escalate and keep the focused-button workflow their header names', () => {
  const plan = planFor(['src/components/spaceKey.ts'], { traced: null });
  assert.equal(plan.mode, 'full');
  assert.deepEqual(plan.unmapped, []);
  const focused = planFor(['src/components/spaceKey.ts'], { traced: null, sprintFocus: true });
  assert.equal(focused.focusApplied, true);
  for (const s of [...FOCUS, 'editor-usability.spec.ts']) assert.ok(focused.specs.includes(s), s);
});

// ci11 fault F2: a CORE file keeps the specs whose header names it beside the shared-change set.
// Before, a src/model/project.ts change planned the shared set alone and dropped
// save-transaction.spec.ts, the one spec that fails on the #1402 reservation regression.
test('ci11: a CORE file keeps the specs its covers headers name beside the shared-change set', () => {
  const coverage = [{ spec: 'save-transaction.spec.ts', test: (f) => f === 'src/model/project.ts' }];
  const plan = planFor(['src/model/project.ts'], { traced: null, sprintFocus: true, coverage });
  assert.equal(plan.focusApplied, true);
  for (const s of [...FOCUS, 'save-transaction.spec.ts']) assert.ok(plan.specs.includes(s), s);
  // Its configured selection is unchanged: CORE still selects the whole configured set.
  assert.equal(planFor(['src/model/project.ts'], { traced: null, coverage }).mode, 'full');
  // The real headers: the spec that fails on the #1402 fault is planned for its file.
  assert.ok(planFor(['src/model/project.ts'], { traced: null, sprintFocus: true }).specs.includes('save-transaction.spec.ts'));
});

// THE POINT OF THE CHANGE, pinned: a new spec with a covers header is planned for a change to the
// file it covers, and nothing in scripts/ is edited to make that true. The header is read by the
// same reader the planner uses, from a directory holding nothing but the new spec.
test('a new spec with a covers header is planned for its file with no edit to the planner', () => {
  const root = mkdtempSync(join(tmpdir(), 'e2e-new-spec-'));
  try {
    mkdirSync(join(root, 'e2e'));
    writeFileSync(
      join(root, 'e2e', 'brand-new.spec.ts'),
      "// covers: src/brand-new-area/**\n\nimport { test } from '@playwright/test';\n",
    );
    const fresh = coverageOf(readSpecHeaders('e2e', root));
    const before = planFor(['src/brand-new-area/thing.ts']);
    assert.equal(before.mode, 'full', 'without the spec, the new area is unmapped');
    const after = planFor(['src/brand-new-area/thing.ts'], { coverage: [...COVERAGE, ...fresh] });
    assert.equal(after.mode, 'subset');
    assert.deepEqual(after.specs, withCritical(['brand-new.spec.ts']));
    assert.deepEqual(after.unmapped, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ── --files: classify PATHS with no git call at all ─────────────────────────
//
// THE RULE: the orchestrator's collision pass needs to know which specs a row's TOUCHES maps to
// BEFORE any branch exists, so there is no ref to diff yet - `node scripts/e2e-affected.mjs
// --list <file>` used to fail with a git error (`fatal: ambiguous argument '<file>...HEAD'`).
// `--files` answers through the exact same
// `planFor` index a ref diff uses, so it cannot drift from what the ref mode would have reported
// for an identical file list, and ref mode itself takes none of these paths.
const E2E_AFFECTED_CLI = fileURLToPath(new URL('./e2e-affected.mjs', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

test('--files needs at least one path', () => {
  const r = parseArgs(['--files']);
  assert.equal(r.ok, false);
  assert.match(r.message, /--files needs at least one path/);
});

test('--files accepts any number of paths, unlike ref mode\'s single positional', () => {
  const r = parseArgs(['--files', 'a.ts', 'b.ts', 'c.ts']);
  assert.equal(r.ok, true);
  assert.equal(r.base, undefined);
  assert.deepEqual(r.files, ['a.ts', 'b.ts', 'c.ts']);
});

test('ref mode is unchanged by --files: a lone base ref still parses exactly as before', () => {
  assert.deepEqual(parseArgs(['abc123']), { ok: true, flags: new Set(), base: 'abc123' });
  const r = parseArgs(['abc123', 'def456']);
  assert.equal(r.ok, false);
  assert.match(r.message, /at most one base ref/);
});

test('--files maps a covered path through the same index a ref diff would use', () => {
  const out = JSON.parse(
    execFileSync(process.execPath, [E2E_AFFECTED_CLI, '--json', '--files', 'src/legal.css'], {
      encoding: 'utf8',
      cwd: REPO_ROOT,
      env: CLI_ENV,
      windowsHide: true,
    }),
  );
  const direct = planFor(['src/legal.css']);
  assert.equal(out.mode, 'subset');
  assert.deepEqual(out.specs, splitByStore(direct.specs).blocking);
  const expected = splitByStore(withCritical(['legal.spec.ts', 'public-chrome-baseline.spec.ts']));
  assert.deepEqual(out.specs, expected.blocking);
  assert.deepEqual(out.quarantined, expected.quarantined);
  assert.equal(out.base, null, '--files has no diff base to report');
});

test('--files reports an unmapped path exactly like the ref mode does', () => {
  const unknown = 'totally-unmapped-fixture-path.xyz';
  const direct = planFor([unknown]);
  assert.equal(direct.mode, 'full', 'the fixture path must actually be unmapped, or this test proves nothing');
  const run = (...extra) => JSON.parse(
    execFileSync(process.execPath, [E2E_AFFECTED_CLI, '--json', '--files', unknown, ...extra], {
      encoding: 'utf8',
      cwd: REPO_ROOT,
      env: CLI_ENV,
      windowsHide: true,
    }),
  );
  // The CLI's default escalation is the shared-change set (since 2026-10-12), named as such;
  // the whole suite is what --full-escalation asks for.
  const shared = run();
  assert.equal(shared.mode, 'subset');
  assert.ok(shared.specs.length > 0, 'the shared set is not empty');
  // planFor selects coverage; the CLI then partitions it into blocking and quarantined specs.
  // Compare both lists so a newly quarantined shared spec neither breaks this test nor vanishes.
  const expected = splitQuarantined(
    planFor([unknown], { sprintFocus: true }).specs,
    quarantinedSpecs(readQuarantine()),
    { changed: [unknown] },
  );
  assert.deepEqual(shared.specs, expected.blocking, 'the CLI and the module agree on blocking coverage');
  assert.deepEqual(shared.quarantined, expected.quarantined, 'every excluded spec is reported for quarantine');
  assert.equal(run('--full-escalation').mode, 'full');
  assert.equal(run('--no-focus').mode, 'full', 'the older spelling still works');
});

// A first draft of `--files` destructured only `{ mode, specs, catalog, unmapped }` from
// `planFor`, silently dropping `configured` - the flag that says a change reaches ONLY a
// configured deployment (e2e/configured/**, hosted Pro's wire contract) and prints the manual,
// not-runnable-in-CI suite it needs (ref mode does the same, on stdout, never in `--json`). A row
// whose TOUCHES lands only there would get no signal at all from the collision pass - the exact
// quiet failure `configured` exists to prevent.
test('--files prints the CONFIGURED-deployment notice, exactly like the ref mode does', () => {
  const file = 'e2e/configured/pro-wizard.spec.ts';
  assert.equal(planFor([file]).configured, true, 'fixture must actually raise the flag, or this test proves nothing');
  const out = execFileSync(process.execPath, [E2E_AFFECTED_CLI, '--list', '--files', file], {
    encoding: 'utf8',
    cwd: REPO_ROOT,
    env: CLI_ENV,
    windowsHide: true,
  });
  assert.match(out, /selects 1 CONFIGURED spec/);
  assert.match(out, /test:e2e:live:queued/);
});

// ── The copy path (scripts/e2e-affected-copy.mjs) ────────────────────────────
//
// A wording-only edit is planned by the specs that name the wording, not by every spec that
// covers the file. The 2026-10-07 wizard copy rows ran 43-51 spec files (652 tests) to prove two
// paragraphs had gone. The fixtures below are cut from those rows' real diffs. The half that
// matters most is the other one: anything that could change behaviour falls back to the normal
// plan, so every "falls back" case here is a hole the copy path must never open.

const STEP = (body, extra = '') => `import Thing from './Thing';
${extra}
export default function Step({ cond, onPick }: Props) {
  const reason = cond ? 'Sign in to use AI - describe any animation.' : 'Nothing to do here.';
  return (
    <div className="wz-step" data-testid="video-step">
      <h3>Describe your video</h3>
${body}
      <Thing reason={reason} description="Video or animation with AI" onPick={onPick} />
    </div>
  );
}
`;
const HINT = `      <p className="hint" style={{ marginTop: 6 }}>
        What is it, how should it move? You get <b>real</b>, editable code.
      </p>`;
const VIDEO_STEP = 'src/components/wizard/steps/VideoStep.tsx';

test('copy path: changed JSX text is a wording edit, and both versions are its terms', () => {
  const edit = copyEdit(VIDEO_STEP, STEP(HINT), STEP(HINT.replace('editable code', "editable code{' '}- previewed live")));
  assert.equal(edit?.kind, 'text');
  assert.ok(edit.terms.some((t) => t.includes('previewed live')), JSON.stringify(edit.terms));
});

test('copy path: removing a static hint paragraph, a prose prop or a sentence is wording', () => {
  // f8f18bade: "Cut the explanatory lines left on the Video step".
  const base = STEP(HINT);
  assert.equal(copyEdit(VIDEO_STEP, base, STEP(''))?.kind, 'text');
  assert.equal(copyEdit(VIDEO_STEP, base, base.replace(' description="Video or animation with AI"', ''))?.kind, 'text');
  assert.equal(copyEdit(VIDEO_STEP, base, base.replace('Sign in to use AI - describe any animation.', 'Sign in to use AI.'))?.kind, 'text');
  // A sentence split over a concatenation collapses to one (ViewingControls in cb740d569).
  const before = "const FLOORS = [{ id: 'relaxed', permits:\n  'Permits text below the broadcast sizes. Nothing is hidden, '\n  + 'and the AI is told.' }];";
  const after = "const FLOORS = [{ id: 'relaxed', permits: 'Permits text below the broadcast sizes.' }];";
  assert.equal(copyEdit(VIDEO_STEP, STEP(HINT, before), STEP(HINT, after))?.kind, 'text');
});

test('copy path: anything that could change behaviour falls back to the normal plan', () => {
  const base = STEP(HINT);
  const pairs = {
    'a new condition around a hint': [base, STEP(`{cond && (\n${HINT}\n)}`)],
    'a changed class': [base, base.replace('className="hint"', 'className="hint warn"')],
    'a changed test id': [base, base.replace('data-testid="video-step"', 'data-testid="video-steps"')],
    'a changed handler': [base, base.replace('onPick={onPick}', 'onPick={() => onPick(1)}')],
    'a hint gaining a test id': [base, base.replace('<p className="hint"', '<p className="hint" data-testid="x"')],
    'a hint gaining an expression': [base, base.replace('editable code.', 'editable code {cond}.')],
    'prose turned into a value word': [base, base.replace("'Nothing to do here.'", "'nothing'")],
    'prose emptied': [base, base.replace("'Nothing to do here.'", "''")],
    'a compared sentence': [
      STEP(HINT, "const same = (x: string) => x === 'Nothing to do here.';"),
      STEP(HINT, "const same = (x: string) => x === 'Nothing to do now.';"),
    ],
    'a sentence passed to a call': [STEP(HINT, "setError('Saving failed here.');"), STEP(HINT, "setError('Saving failed now.');")],
    'a selector-shaped string': [STEP(HINT, "const sel = '.wz-step .hint';"), STEP(HINT, "const sel = '.wz-step .note';")],
    'a class-list string': [STEP(HINT, "const cls = 'wz-step hint';"), STEP(HINT, "const cls = 'wz-step note';")],
    'an edit the scanner cannot follow': [base, base.replace('</div>', '')],
    // The review of 2026-10-08 found each of these classified as copy; each one changes behaviour.
    'a label moving out of its button': [
      STEP('<button onClick={f}><span>Save show</span></button>'),
      STEP('<button onClick={f}></button><span>Save show</span>'),
    ],
    'a symbol label': [STEP('<button onClick={f}>+</button>'), STEP('<button onClick={f}>×</button>')],
    'a style value on a static element': [
      STEP(`<span className="x" style={{ display: 'none' }}>Hi there</span>`),
      STEP(`<span className="x" style={{ display: 'block' }}>Hi there</span>`),
    ],
    'an indexed key': [STEP(HINT, "const c = COLORS['Lower third.'];"), STEP(HINT, "const c = COLORS['Lower thirds.'];")],
    'an allowlist entry': [
      STEP(HINT, "const ok = ['Draft mode.', 'Live mode.'].includes(s);"),
      STEP(HINT, "const ok = ['Draft mode.', 'Live now.'].includes(s);"),
    ],
    'a concatenation compared': [
      STEP(HINT, "const ok = s === P + 'Saved here.';"),
      STEP(HINT, "const ok = s === P + 'Saved now.';"),
    ],
    'a concatenation that ends in a comparison': [
      STEP(HINT, "const ok = 'Saved ' + 'Here now.' === s;"),
      STEP(HINT, "const ok = 'Saved ' + 'There now.' === s;"),
    ],
    'a storage key': [
      STEP(HINT, "const KEY = 'NoaCG Studio: last project';"),
      STEP(HINT, "const KEY = 'NoaCG Studio: last projects';"),
    ],
    'an id value': [STEP(HINT, "f({ id: 'Lower Third.' });"), STEP(HINT, "f({ id: 'Lower Thirds.' });")],
    'a behaviour prop appearing': [base, base.replace('onPick={onPick} />', 'onPick={onPick} confirm="Delete this show?" />')],
  };
  for (const [what, [from, to]] of Object.entries(pairs)) {
    assert.notEqual(from, to, `${what}: the fixture must actually change`);
    assert.equal(copyEdit(VIDEO_STEP, from, to), null, `${what} must fall back`);
  }
  // Words that trade PLACES are wording too, but every word that moved is a term, so the specs
  // that click either label run. Compared as a bag of words, this used to plan nothing at all.
  const swaps = [
    [
      STEP('<button onClick={f}>Save show</button><button onClick={g}>Delete show</button>'),
      STEP('<button onClick={f}>Delete show</button><button onClick={g}>Save show</button>'),
    ],
    [STEP('{s && <p>First hint.</p>}{g && <p>Second hint.</p>}'), STEP('{s && <p>Second hint.</p>}{g && <p>First hint.</p>}')],
  ];
  for (const [from, to] of swaps) assert.equal(copyEdit(VIDEO_STEP, from, to)?.terms.length, 2);
});

test('copy path: only UI sources outside the catalog take it, and a new or deleted file never does', () => {
  const [a, b] = [STEP(HINT), STEP('')];
  assert.equal(copyEdit('src/templates/lower-third/Card.tsx', a, b), null, 'catalog text is measured output');
  assert.equal(copyEdit('src/model/prompts.ts', "export const P = 'Make it bold.';", "export const P = 'Make it loud.';"), null, 'plain .ts may be a prompt');
  assert.equal(copyEdit(VIDEO_STEP, null, b), null);
  assert.equal(copyEdit(VIDEO_STEP, a, null), null);
});

test('copy path: HTML text and labels are wording, scripts and links are not', () => {
  const page = (h1, href = '/app', script = 'go()') => `<!doctype html><html><head><title>NoaCG</title><script>${script}</script></head>
<body><h1 class="hero">${h1}</h1><a href="${href}" title="Start creating now">Start</a></body></html>`;
  assert.equal(copyEdit('whats-new.html', page('Create live graphics.'), page('Create <b>live</b> graphics. Run the show.'))?.kind, 'text');
  assert.equal(copyEdit('whats-new.html', page('Hi there.'), page('Hi there.', '/app/new')), null);
  assert.equal(copyEdit('whats-new.html', page('Hi there.'), page('Hi there.', '/app', 'stop()')), null);
  // A `>` inside a quoted value does not end the tag, so the link after it is still code.
  const quoted = (href) => `<p><a title="A > B" href="${href}">Go there</a></p>`;
  assert.equal(copyEdit('whats-new.html', quoted('/old'), quoted('/new')), null);
  assert.equal(copyEdit('whats-new.html', '<p><i class="icon">now</i></p>', '<p><i class="icon hidden">now</i></p>'), null, 'a class on inline formatting');
});

test('copy path: a CSS edit that only repaints classes is copy; size, place, visibility and tokens are not', () => {
  const css = (decl, sel = '.wz-hero h1, .wz-hero p') =>
    `:root { --gap: 4px; }\n${sel} { margin: 0; ${decl} }\n@media (max-width: 600px) { .wz-card { color: red; } }\n`;
  assert.deepEqual(cssEditClasses(css('color: red;'), css('color: blue;')), ['wz-hero']);
  assert.deepEqual(cssEditClasses(css(''), css('').replace('color: red', 'color: blue')), ['wz-card']);
  assert.equal(copyEdit('src/styles/home.css', css('color: red;'), css('color: blue;'))?.kind, 'class');
  const notPaint = {
    'visibility': ['display: block;', 'display: none;'],
    'size': ['height: 20px;', 'height: 0;'],
    'spacing': ['padding: 2px;', 'padding: 4px;'],
    'a prefixed move': ['-webkit-transform: none;', '-webkit-transform: translateX(-9999px);'],
    'a filter': ['filter: none;', 'filter: opacity(0);'],
  };
  for (const [what, [from, to]] of Object.entries(notPaint)) assert.equal(cssEditClasses(css(from), css(to)), null, what);
  assert.equal(cssEditClasses(css(''), css('').replace('--gap: 4px', '--gap: 8px')), null, 'a token fans out');
  assert.equal(cssEditClasses(css('color: red;', 'h1'), css('color: blue;', 'h1')), null, 'an unclassed element');
  assert.equal(cssEditClasses(css('color: red;', ':not(.x)'), css('color: blue;', ':not(.x)')), null, 'a negation matches unclassed elements');
  assert.equal(cssEditClasses('.a { color: red; }\n.b { color: red; }', '.b { color: red; }\n.a { color: red; }'), null, 'the cascade is order');
  assert.equal(cssEditClasses('.a { color: red; color: blue; }', '.a { color: blue; color: red; }'), null, 'so is a rule\'s own order');
});

test('copy path: a spec names wording by a distinctive phrase, and a single word only whole', () => {
  assert.ok(phraseMeets('rows here are content', 'rows here are content, not fields: on air you edit them.'));
  assert.ok(phraseMeets('sign in to use ai. and more', 'sign in to use ai.'), 'the wording inside a longer assertion');
  assert.ok(phraseMeets('save', 'save'));
  assert.ok(!phraseMeets('image', 'your first image is placed automatically.'), 'one word is not the sentence');
  assert.ok(!phraseMeets('on air', 'what reads on air at the distance above.'), 'too short to be distinctive');
  assert.ok(!phraseMeets('editable preview', 'an editable previewed live'), 'not inside a longer word');
  const specs = new Map([
    ['a.spec.ts', "await expect(page.getByTestId('field-plan-hint')).toContainText('Rows here are CONTENT');"],
    ['b.spec.ts', "await expect(page.locator('h1')).toHaveText(/^\\s*Create live graphics\\.\\s+Run the show\\.\\s*$/);"],
    ['c.spec.ts', "await page.getByText('image').click(); await page.locator('.wz-hero').isVisible();"],
  ]);
  assert.deepEqual(specsNaming({ kind: 'text', terms: ['Rows here are CONTENT, not fields: edit them.'] }, specs), ['a.spec.ts']);
  // A regex reads as its literal runs; the old wording is a term too, so its spec is found.
  assert.deepEqual(specsNaming({ kind: 'text', terms: ['Create live graphics. Run the show.', 'Create live graphics. Run it all.'] }, specs), ['b.spec.ts']);
  assert.deepEqual(specsNaming({ kind: 'class', terms: ['wz-hero'] }, specs), ['c.spec.ts']);
  assert.deepEqual(specsNaming({ kind: 'class', terms: ['wz'] }, specs), [], 'a class is matched whole');
});

test('copy path: a wording edit plans only the specs that name it, while a logic edit still plans its coverage', () => {
  const coverage = [
    { spec: 'wizard-a.spec.ts', test: (f) => f.startsWith('src/components/wizard/') },
    { spec: 'wizard-b.spec.ts', test: (f) => f.startsWith('src/components/wizard/') },
    { spec: 'shots.spec.ts', test: (f) => f.startsWith('src/components/') },
  ];
  const specTexts = new Map([
    ['wizard-a.spec.ts', "toContainText('Describe your video')"],
    ['wizard-b.spec.ts', "click('Create')"],
    ['names-it.spec.ts', "toContainText('real, editable code')"],
    ['shots.spec.ts', 'toHaveScreenshot()'],
  ]);
  const edit = copyEdit(VIDEO_STEP, STEP(HINT), STEP(''));
  const copy = planFor([VIDEO_STEP], { coverage, copyEdits: new Map([[VIDEO_STEP, edit]]), specTexts, baselined: ['shots.spec.ts'], critical: [] });
  assert.deepEqual(copy.specs, ['names-it.spec.ts', 'shots.spec.ts'], 'the naming spec, plus the screenshot spec that covers the file');
  assert.deepEqual(copy.copyOnly, [VIDEO_STEP]);
  // Longer wording can break a fit without naming it, so the covering specs that measure stay.
  const longer = copyEdit(VIDEO_STEP, STEP(''), STEP(HINT));
  assert.equal(longer.grew, true);
  assert.equal(edit.grew, false);
  const opts = { coverage, specTexts, baselined: [], measuring: ['wizard-b.spec.ts'], critical: [] };
  assert.deepEqual(planFor([VIDEO_STEP], { ...opts, copyEdits: new Map([[VIDEO_STEP, longer]]) }).specs, ['names-it.spec.ts', 'wizard-b.spec.ts']);
  assert.deepEqual(planFor([VIDEO_STEP], { ...opts, copyEdits: new Map([[VIDEO_STEP, edit]]) }).specs, ['names-it.spec.ts']);
  const logic = planFor([VIDEO_STEP], { coverage, specTexts, baselined: ['shots.spec.ts'], critical: [] });
  assert.deepEqual(logic.specs, ['shots.spec.ts', 'wizard-a.spec.ts', 'wizard-b.spec.ts'], 'a file absent from copyEdits plans as before');
  // A class-only restyle of a CORE stylesheet no longer escalates; any other stylesheet edit still does.
  const sheet = 'src/styles/wizard-entry.css';
  const restyle = copyEdit(sheet, '.wz-hero { color: red; }\n', '.wz-hero { color: blue; }\n');
  assert.equal(planFor([sheet], { coverage, copyEdits: new Map([[sheet, restyle]]), specTexts, critical: [] }).mode, 'none');
  assert.equal(planFor([sheet], { coverage }).mode, 'full');
});

test('copy path: a branch reads each edit from its merge-base and its working tree', () => {
  const repo = mkdtempSync(join(tmpdir(), 'e2e-affected-copy-'));
  const git = (...args) =>
    execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();
  const write = (rel, text) => {
    mkdirSync(dirname(join(repo, rel)), { recursive: true });
    writeFileSync(join(repo, rel), text);
  };
  try {
    git('init', '-b', 'main');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'user.name', 'Test');
    git('config', 'commit.gpgsign', 'false');
    write(VIDEO_STEP, STEP(HINT));
    write('src/components/Other.tsx', STEP(HINT));
    write('e2e/names-it.spec.ts', "toContainText('real, editable code')");
    write('e2e/_helper.ts', "export const go = (p) => p.getByText('Describe your video');");
    write('e2e/via-helper.spec.ts', "import { go } from './_helper';\nconst r = el.getBoundingClientRect();");
    write('e2e/shots.spec.ts-snapshots/a.png', 'png');
    git('add', '-A');
    git('commit', '-m', 'base');
    git('checkout', '-b', 'feature');
    write(VIDEO_STEP, STEP(''));
    git('commit', '-am', 'cut a hint');
    write('src/components/Other.tsx', STEP(HINT).replace('className="hint"', 'className="note"')); // uncommitted, and logic
    write('src/components/New.tsx', STEP(HINT)); // untracked: no old side
    const changed = [VIDEO_STEP, 'src/components/Other.tsx', 'src/components/New.tsx'];
    const { copyEdits, specTexts, baselined, measuring } = copyContext('main', changed, repo);
    assert.deepEqual([...copyEdits.keys()], [VIDEO_STEP]);
    assert.deepEqual([...specTexts.keys()].sort(), ['names-it.spec.ts', 'via-helper.spec.ts']);
    assert.deepEqual(baselined, ['shots.spec.ts']);
    assert.deepEqual(measuring, ['via-helper.spec.ts']);
    // The video step's heading is unchanged, so the helper that reads it is not named; the
    // removed hint is.
    assert.deepEqual(specsNaming(copyEdits.get(VIDEO_STEP), specTexts), ['names-it.spec.ts']);
    assert.match(specTexts.get('via-helper.spec.ts'), /Describe your video/, 'a helper\'s wording counts as its spec\'s');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

// The scanner is hand-written so the planner stays dependency-free (CI's plan job installs
// nothing). Its one dangerous failure is reading CODE as words, which would let a code change
// through as copy. So it is held to the TypeScript parser on every component in the repository:
// the same JSX text, the same string literals, the same template chunks and the same elements.
test('copy path: the scanner reads every .tsx in src exactly as the TypeScript parser does', async () => {
  const ts = (await import('typescript')).default;
  const files = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (p.endsWith('.tsx')) files.push(p);
    }
  };
  walk(join(REPO_ROOT, 'src'));
  assert.ok(files.length > 100, `found only ${files.length} components`);
  const norm = (s) => s.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\s+/g, ' ').trim();
  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const want = [];
    const visit = (node) => {
      const jsxChild = () => ts.isJsxExpression(node.parent) && (ts.isJsxElement(node.parent.parent) || ts.isJsxFragment(node.parent.parent));
      if (ts.isJsxText(node)) {
        if (norm(node.text)) want.push(`text ${norm(node.text)}`);
      } else if (ts.isStringLiteral(node)) {
        if (!jsxChild()) want.push(`str ${node.getText(sf).slice(1, -1)}`);
        else if (norm(node.text)) want.push(`text ${norm(node.text)}`);
      } else if (ts.isNoSubstitutionTemplateLiteral(node)) {
        want.push(`chunk ${node.getText(sf).slice(1, -1)}`);
      } else if (ts.isTemplateExpression(node)) {
        want.push(`chunk ${node.head.getText(sf).slice(1, -2)}`);
        for (const s of node.templateSpans) want.push(`chunk ${s.literal.getText(sf).slice(1, ts.isTemplateTail(s.literal) ? -1 : -2)}`);
      } else if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        want.push(`el ${node.tagName.getText(sf)}`);
      } else if (ts.isJsxOpeningFragment(node)) want.push('el ');
      ts.forEachChild(node, visit);
    };
    visit(sf);
    const got = [];
    for (const t of scanScript(src)) {
      if (t.t === 'jsxtext') { if (norm(t.v)) got.push(`text ${norm(t.v)}`); }
      else if (t.t === 'str') got.push(`str ${t.v}`);
      else if (t.t === 'chunk') got.push(`chunk ${t.v}`);
      else if (t.t === 'jsxopen') got.push(`el ${t.name}`);
    }
    assert.deepEqual(got.sort(), want.sort(), file);
  }
});

test('off CI a whole-suite plan is refused, and a one- or two-spec plan runs', () => {
  const two = { mode: 'subset', specs: ['project.spec.ts', 'wizard.spec.ts'], catalog: false };
  for (const plan of [{ ...two, specs: ['project.spec.ts'] }, two]) {
    const here = localRunPolicy(plan);
    assert.equal(here.refusal, null);
    assert.deepEqual(runsFor({ ...plan, catalog: here.catalog }), [
      { name: 'suite', args: ['playwright', 'test', ...plan.specs.map(specFilterArg)], env: { NOACG_E2E_EXPECTED_SPECS: plan.specs.join(' ') } },
    ]);
  }
  // The whole suite, and the focus set an escalation collapses to, go to GitHub Actions.
  for (const plan of [{ mode: 'full', specs: [], catalog: true }, { mode: 'subset', specs: ['a.spec.ts'], focusApplied: true }]) {
    assert.match(localRunPolicy(plan).refusal, /runs on GitHub Actions/);
  }
  // The catalog gate is a whole-catalog run: left to CI here, kept on CI.
  assert.equal(localRunPolicy({ ...two, catalog: true }).catalog, false);
  assert.deepEqual(localRunPolicy({ mode: 'full', specs: [], catalog: true }, { ci: true }), { refusal: null, catalog: true });
});

// THE FIVE SHAPES (docs/work-specs/e2e-suite-budget/evidence/selection-audit.md): what a pull
// request plans for a playout-only, a catalog-template, an editor-only, a shared and an uncertain
// change. Pinned on shape, not on counts, so a header edit does not break this and a change to the
// rules or the lists does.
test('a playout-only change plans the playout journeys and no editor spec, as a subset', () => {
  const plan = planFor(['src/components/home/CueRundown.tsx'], { sprintFocus: true });
  assert.equal(plan.mode, 'subset');
  assert.equal(plan.focusApplied, false);
  assert.ok(plan.specs.includes('playout-folders.spec.ts'));
  assert.ok(!plan.specs.some((s) => s.startsWith('editor-')), 'no editor spec for a rundown change');
});

test('one catalog template added plans the catalog enumerators and raises the catalog gate', () => {
  const plan = planFor(['src/templates/lowerThirds/lt99.ts'], { sprintFocus: true });
  assert.equal(plan.mode, 'subset');
  assert.equal(plan.catalog, true);
  assert.ok(plan.specs.includes('catalog-baseline.spec.ts'));
  assert.ok(!plan.specs.includes('playout-folders.spec.ts'), 'a design file is not a rundown change');
});

test('an editor-only change plans the editor specs and no playout journey', () => {
  const plan = planFor(['src/components/editorFoundation/commandAdapter.ts'], { sprintFocus: true });
  assert.equal(plan.mode, 'subset');
  assert.ok(plan.specs.includes('editor-groups.spec.ts'));
  assert.ok(!plan.specs.includes('playout-folders.spec.ts'));
});

test('a shared model, rendering or storage change runs the shared-change set, and only --full-escalation runs everything', () => {
  for (const file of ['src/model/structure.ts', 'src/preview/settleGraphic.ts', 'src/store/templateStore.ts']) {
    const shared = planFor([file], { sprintFocus: true });
    assert.equal(shared.mode, 'subset', file);
    assert.equal(shared.focusApplied, true, file);
    assert.ok(shared.specs.includes('playout-folders.spec.ts') && shared.specs.includes('wizard-kit.spec.ts'), `${file} runs the journeys`);
    assert.equal(planFor([file], { sprintFocus: false }).mode, 'full', `${file} runs everything only when asked`);
  }
});

// #1349: importTemplate is CORE, and until ci11 its covers header was bypassed before the shared
// set was applied. Pin the journey through the default CLI too; a full-suite plan would hide a miss.
for (const [shape, changed] of [
  ['package import', ['src/model/importTemplate.ts']],
  ['shared model', ['src/model/structure.ts']],
  ['shared storage', ['src/store/templateStore.ts']],
  ['integration union', ['src/model/importTemplate.ts', 'src/legal.css', 'src/templates/lowerThirds/lt01.ts', 'e2e/configured/pro-wizard.spec.ts']],
]) {
  test(`${shape} selects the CLI round-trip journey before landing`, () => {
    const plan = planFor(changed, { sprintFocus: true });
    assert.equal(plan.mode, 'subset');
    assert.equal(plan.focusApplied, true);
    assert.ok(plan.specs.includes('editor-cli-round-trip.spec.ts'), '#1349 must not escape to main');

    const parts = changed.map((file) => planFor([file], { sprintFocus: true }));
    assert.deepEqual(plan.specs, [...new Set(parts.flatMap((part) => part.specs))].sort(), 'keep every constituent selection');
    assert.equal(plan.catalog, parts.some((part) => part.catalog));
    assert.equal(plan.configured, parts.some((part) => part.configured));

    const cli = JSON.parse(execFileSync(process.execPath, [E2E_AFFECTED_CLI, '--json', '--files', ...changed], {
      cwd: REPO_ROOT, encoding: 'utf8', env: CLI_ENV, windowsHide: true,
    }));
    assert.equal(cli.mode, 'subset');
    assert.ok(cli.specs.includes('editor-cli-round-trip.spec.ts'), 'the journey must reach the blocking CLI plan');
    assert.equal(cli.catalog, plan.catalog);
    // `quarantined` holds e2e/ paths (the store's identity), `specs` bare planner names.
    assert.deepEqual([...cli.specs, ...cli.quarantined.map(planIdentity)].sort(), plan.specs);
  });
}

test('docs-only CLI plans no browser tests after adding the round-trip journey', () => {
  const cli = JSON.parse(execFileSync(process.execPath, [E2E_AFFECTED_CLI, '--json', '--files', 'docs/ARCHITECTURE.md'], {
    cwd: REPO_ROOT, encoding: 'utf8', env: CLI_ENV, windowsHide: true,
  }));
  assert.equal(cli.mode, 'none');
  assert.deepEqual(cli.specs, []);
  assert.equal(cli.catalog, false);
});

test('an uncertain change (a new file no header names) escalates to the shared-change set and is named as unmapped', () => {
  const plan = planFor(['src/sync/replication.ts'], { sprintFocus: true });
  assert.equal(plan.focusApplied, true);
  assert.deepEqual(plan.unmapped, ['src/sync/replication.ts']);
  const helper = planFor(['e2e/_newhelper.ts'], { sprintFocus: true });
  assert.equal(helper.focusApplied, true, 'a new e2e helper is shared code');
  assert.equal(planFor(['docs/ARCHITECTURE.md'], { sprintFocus: true }).mode, 'none', 'a doc plans nothing');
});

test('a full run still knows whether the change it carries needs the catalog gate', () => {
  assert.equal(catalogForChange(['src/templates/lowerThirds/lt01.ts']), true, 'a design file raises it');
  assert.equal(catalogForChange(['src/model/structure.ts']), true, 'a core file escalates and so assumes the catalog');
  assert.equal(catalogForChange(['src/something/new.ts']), true, 'an unmapped path escalates and so assumes the catalog');
  assert.equal(catalogForChange(['docs/GOALS.md', 'e2e/quarantine.json']), false, 'a landing the suite cannot see does not');
  assert.equal(catalogSince(undefined), true, 'no ref raises it');
  assert.equal(catalogSince('0000000000000000000000000000000000000000'), true, 'the null sha of a first push raises it');
  assert.equal(catalogSince('not-a-ref-anyone-has'), true, 'a ref git cannot diff raises it');
});

// ── cicd-improvement ci04: broad/shared and catalog selection (AC-4) ───────────────────────────
// The archived defects, as reported against main 55f98f9e6 and reproduced at 99c461b8
// (docs/work-specs/cicd-improvement/evidence/phase-ci04.md): a broad file planned its one curated
// spec, and a shared file that reaches designs planned the shared-change set with catalog:false
// because sprint focus dropped the catalog coupling. Each is pinned at the planner and through the
// blocking CLI CI runs.
const broadMap = (file) => ({ files: new Map([[file, ['a.spec.ts']]]), broad: new Set([file]), broadEscalates: true, problem: null });

test('ci04: a broad traced file plans at least the shared-change set, not only its curated header', () => {
  const file = 'src/components/canvas/CanvasGuides.tsx';
  const curated = planFor([file], { sprintFocus: true });
  assert.equal(curated.focusApplied, false, 'its header alone names a narrow subset - the defect shape');
  const plan = planFor([file], { sprintFocus: true, traced: broadMap(file) });
  assert.equal(plan.focusApplied, true);
  for (const s of [...FOCUS, ...curated.specs]) assert.ok(plan.specs.includes(s), `${s} is planned`);
  assert.deepEqual(plan.tracedBroad, [file]);
  assert.equal(planFor([file], { sprintFocus: false, traced: broadMap(file) }).mode, 'full', '--full-escalation runs everything');
});

test('ci04: the catalog reach is read off the catalog specs and holds what they render through', () => {
  const reach = checkoutCatalogReach();
  assert.ok(reach instanceof Set && reach.size > 0, 'the checkout reach is known');
  for (const f of ['src/templates/catalog.ts', 'src/preview/composeDocument.ts', 'src/validation/runtimeBench.ts', 'src/model/easings.ts', 'src/export/bundledFonts.ts', 'src/export/targets/ograf.ts']) {
    assert.ok(reach.has(f), `${f} is in the reach`);
  }
  for (const f of ['src/styles/base.css', 'src/components/canvas/CanvasGuides.tsx']) assert.ok(!reach.has(f), `${f} is outside it`);
  assert.ok(inCatalogReach('e2e/fixtures/svg-corpus/any.svg', reach), 'ograf-parity reads the SVG corpus from disk');
  assert.equal(planFor(['e2e/fixtures/svg-corpus/any.svg'], { sprintFocus: true }).catalog, true);
});

const CI04_SHARED = [
  ['src/model/easings.ts', 'a shared model file 21 template files import'],
  ['src/preview/composeDocument.ts', 'the composer every catalog spec renders through'],
  ['package.json', 'the dependency manifest, which the import walk cannot resolve'],
  ['package-lock.json', 'the resolved dependencies'],
  ['vite.config.ts', 'the build config that serves every design'],
];
for (const [file, why] of CI04_SHARED) {
  test(`ci04: ${file} (${why}) raises the catalog gate under sprint focus`, () => {
    const plan = planFor([file], { sprintFocus: true });
    assert.equal(plan.focusApplied, true);
    assert.equal(plan.catalog, true);
  });
}

test('ci04: the CLI CI branches on raises the catalog gate for a reached module and a manifest', () => {
  for (const file of ['src/model/easings.ts', 'package.json']) {
    const cli = JSON.parse(execFileSync(process.execPath, [E2E_AFFECTED_CLI, '--json', '--files', file], { cwd: REPO_ROOT, encoding: 'utf8', env: CLI_ENV, windowsHide: true }));
    assert.equal(cli.catalog, true, file);
  }
});

test('ci04: a script a catalog spec imports raises the catalog gate though the offline suite ignores it', () => {
  assert.ok(checkoutCatalogReach().has('scripts/rules.mjs'), 'mark-height and multicol-containment import it');
  const plan = planFor(['scripts/rules.mjs'], { sprintFocus: true, quarantined: [] });
  assert.equal(plan.catalog, true);
  // ci05: the offline specs that import it by path are its readers now; before, it planned none.
  // #1334: globalSetup loads it before every spec, so the critical journeys join them as a smoke set.
  assert.deepEqual(plan.specs, withCritical(['creative-pilot.spec.ts', 'no-old-editor.spec.ts', 'project.spec.ts', 'stage-fit-determinism.spec.ts', 'template-escaping.spec.ts']));
  assert.equal(plan.focusApplied, false);
});

test('ci04: a font file or a non-escalating module in the reach raises the catalog gate on its own', () => {
  for (const file of ['public/fonts/anton.woff2', 'src/export/bundledFonts.ts']) {
    const plan = planFor([file], { sprintFocus: true });
    assert.equal(plan.focusApplied, false, file);
    assert.equal(plan.catalog, true, file);
  }
});

test('ci04: an escalation the reach proves outside the catalog keeps the shared-change set without the catalog gate', () => {
  const plan = planFor(['src/styles/base.css'], { sprintFocus: true });
  assert.equal(plan.focusApplied, true, 'shared protection is kept');
  assert.equal(plan.catalog, false, 'no catalog spec loads app styles');
  assert.equal(planFor(['src/styles/base.css'], { sprintFocus: false }).catalog, true, 'a full run still assumes it');
});

test('ci04: an unknown reach, an unknown root file or a stale map never plans an escalation without the catalog gate', () => {
  assert.equal(planFor(['src/styles/base.css'], { sprintFocus: true, catalogReach: null }).catalog, true, 'no reach: every escalation raises it');
  const unknownRoot = planFor(['some-new-root.config.mjs'], { sprintFocus: true });
  assert.deepEqual(unknownRoot.unmapped, ['some-new-root.config.mjs']);
  assert.equal(unknownRoot.catalog, true, 'a file outside src/ is a dependency the walk cannot resolve');
  const stale = { files: new Map(), broad: new Set(), problem: 'stale' };
  assert.equal(planFor(['scripts/e2e-lists.mjs'], { sprintFocus: true, traced: stale }).catalog, true, 'a stale-map escalation outside src/ raises it');
  assert.equal(planFor(['src/brandTokens.css'], { sprintFocus: true, traced: stale, catalogReach: null }).catalog, true, 'and any one while the reach is unknown');
  // The traced map and the catalog reach answer different questions: a stale map escalates the
  // offline plan, while the import reach still proves an app stylesheet outside the catalog.
  assert.equal(planFor(['src/brandTokens.css'], { sprintFocus: true, traced: stale }).catalog, false);
  const unknownNew = planFor(['src/sync/replication.ts'], { sprintFocus: true, catalogReach: null });
  assert.equal(unknownNew.focusApplied, true, 'an unmapped module still escalates');
  assert.equal(unknownNew.catalog, true);
  assert.equal(unknownNew.catalogReachUnknown, true, 'and the plan says why');
  // #1863: a file only the reach would have raised the gate for says so too, with nothing escalated.
  const reachOnly = planFor(['src/export/bundledFonts.ts'], { sprintFocus: true, catalogReach: null });
  assert.deepEqual([reachOnly.focusApplied, reachOnly.catalogReachUnknown], [false, true]);
  assert.equal(planFor(['src/export/bundledFonts.ts'], { sprintFocus: true }).catalogReachUnknown, false);
});

test('ci04: catalogReachOf follows Node helpers and page imports, and refuses what it cannot resolve', () => {
  const files = {
    'e2e/catalog/a.spec.ts': "import { toApp } from '../_bench';\nawait page.evaluate(async () => { await import('/src/templates/catalog.ts'); });",
    'e2e/_bench.ts': "import { x } from '../src/render/runtimeScript';\nconst m = await import('/src/preview/composeDocument.ts');",
    'src/render/runtimeScript.ts': '',
    'src/templates/catalog.ts': "import { lt } from './lt01';",
    'src/templates/lt01.ts': "import { ease } from '../model/easings';",
    'src/model/easings.ts': '',
    'src/preview/composeDocument.ts': "import './frame.css';",
    'src/preview/frame.css': '',
    'src/styles/app.css': '',
  };
  const read = (f) => files[f] ?? null;
  const reach = catalogReachOf(['e2e/catalog/a.spec.ts'], read);
  assert.deepEqual([...reach].filter((f) => f.startsWith('src/')).sort(), ['src/model/easings.ts', 'src/preview/composeDocument.ts', 'src/preview/frame.css', 'src/render/runtimeScript.ts', 'src/templates/catalog.ts', 'src/templates/lt01.ts']);
  assert.ok(reach.has('e2e/_bench.ts') && reach.has('e2e/catalog/a.spec.ts'), 'the Node side is in it too');
  // STRICT: an edge the walk cannot follow makes the whole answer unknown, never a smaller set.
  const withFile = (extra) => (f) => ({ ...files, ...extra })[f] ?? null;
  const strict = (extra) => catalogReachOf(['e2e/catalog/a.spec.ts'], withFile(extra));
  assert.equal(strict({ 'src/model/easings.ts': "import { x } from './gone';" }), null, 'an unresolvable relative import');
  assert.equal(strict({ 'src/model/easings.ts': "const m = import.meta.glob('./curves/*.ts');" }), null, 'a glob');
  assert.equal(strict({ 'src/preview/frame.css': "@import './missing.css';" }), null, 'an unresolvable CSS @import');
  assert.equal(strict({ 'src/model/easings.ts': "const u = new URL('./missing.wasm', import.meta.url);" }), null, 'an unresolvable asset URL');
  const tsx = strict({ 'src/model/easings.ts': "import { Frame } from './Frame';", 'src/model/Frame.tsx': '' });
  assert.ok(tsx.has('src/model/Frame.tsx'), 'a .tsx module resolves as the bundler does');
  const css = strict({ 'src/preview/frame.css': "@import './tokens.css';", 'src/preview/tokens.css': '' });
  assert.ok(css.has('src/preview/tokens.css'), 'a CSS @import is followed');
  const dir = strict({ 'e2e/_bench.ts': "const CORPUS = new URL('./fixtures/corpus/', import.meta.url);\nconst m = await import('/src/preview/composeDocument.ts');" });
  assert.ok(inCatalogReach('e2e/fixtures/corpus/a.svg', dir), 'a directory read from disk holds every file under it');
  assert.ok(!inCatalogReach('e2e/fixtures/other/a.svg', dir));
  assert.ok(strict({ 'src/model/easings.ts': "const out = `s.src = new URL('./${lib.lottie}', import.meta.url).href;`;" }), 'emitted text inside a template literal is not an import');
  const commented = strict({ 'e2e/_bench.ts': "// await import('/src/old.ts');\nconst m = await import('/src/preview/composeDocument.ts');" });
  assert.ok(commented, 'a commented-out page import is not read');
  // #1863: code after a comment that closes on its own line is code, on the Node and the src side.
  const after = strict({
    'e2e/_bench.ts': "/* the page side */ const m = await import('/src/preview/composeDocument.ts');\n/* off */ // await import('/src/old.ts');",
    'src/model/easings.ts': "/* a */ /* b */ import { y } from './curve';\n/** import z from './gone' */",
    'src/model/curve.ts': '',
  });
  assert.ok(after.has('src/preview/composeDocument.ts') && after.has('src/model/curve.ts'));
  assert.equal(catalogReachOf([], read), null, 'no catalog spec: unknown');
  assert.equal(catalogReachOf(['e2e/catalog/b.spec.ts'], (f) => (f === 'e2e/catalog/b.spec.ts' ? "const x = 1;" : null)), null, 'no page import: unknown');
  assert.equal(catalogReachOf(['e2e/catalog/c.spec.ts'], (f) => (f === 'e2e/catalog/c.spec.ts' ? "await import('/src/gone.ts');" : null)), null, 'a page import naming no file: unknown');
  assert.equal(outsideCatalog('src/styles/app.css', reach), true);
  assert.equal(outsideCatalog('src/model/easings.ts', reach), false);
  assert.equal(outsideCatalog('public/fonts/x.woff2', reach), false, 'not a module the walk can see');
  assert.equal(outsideCatalog('src/styles/app.css', null), false, 'no reach proves nothing');
});

test('ci04: the catalog flag of a combined change is the union of its parts', () => {
  const changed = ['src/styles/base.css', 'src/model/easings.ts', 'docs/GOALS.md'];
  const parts = changed.map((f) => planFor([f], { sprintFocus: true }).catalog);
  const { catalog } = planFor(changed, { sprintFocus: true });
  assert.equal(catalog, parts.some(Boolean));
  assert.equal(catalog, true);
});

// ── ci05: path selection (cicd-improvement P1b, AC-4) ─────────────────────────
// Each case reproduces a reported narrowing first (the defect is the `readers: null` or old-shape
// answer), then pins the corrected plan.
import { ESCALATES_WITH_HEADERS, PATH_ROUTE_PAGES, SHORT_ROUTES, checkoutReaders, readerIndex, readersOf } from './e2e-affected.mjs';
import { specRegexes } from './e2e-affected-copy.mjs';

test('ci05: a rename contributes its old and its new path, committed or staged', () => {
  const repo = mkdtempSync(join(tmpdir(), 'e2e-affected-rename-'));
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();
  const write = (rel, text) => {
    mkdirSync(dirname(join(repo, rel)), { recursive: true });
    writeFileSync(join(repo, rel), text);
  };
  try {
    git('init', '-b', 'main');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'user.name', 'Test');
    git('config', 'commit.gpgsign', 'false');
    const body = Array.from({ length: 40 }, (_, i) => `export const v${i} = ${i};`).join('\n');
    write('src/model/moved.ts', body);
    write('src/model/staged.ts', `${body}\n// staged`);
    git('add', '.');
    git('commit', '-m', 'base');
    const base = git('rev-parse', 'HEAD');
    mkdirSync(join(repo, 'src/feature'));
    git('mv', 'src/model/moved.ts', 'src/feature/moved.ts');
    git('commit', '-m', 'move a core file out of src/model');
    git('mv', 'src/model/staged.ts', 'src/feature/staged.ts');
    write('src/feature/new dir/untracked file.ts', 'export const u = 1;');
    // The defect: what `git diff --name-only` (rename detection on) reported, the new path alone.
    assert.deepEqual(git('diff', '--name-only', `${base}...HEAD`).split('\n'), ['src/feature/moved.ts']);
    const changed = changedFilesSince(base, repo).sort();
    assert.deepEqual(changed, ['src/feature/moved.ts', 'src/feature/new dir/untracked file.ts', 'src/feature/staged.ts', 'src/model/moved.ts', 'src/model/staged.ts']);
    const plan = planFor(changed, { traced: null, readers: null, catalogReach: null });
    assert.equal(plan.mode, 'full', 'the old src/model path escalates as core');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('ci05: readerIndex reads literal paths, routes and imports, and nothing it cannot resolve', () => {
  const sources = new Map([
    ['e2e/a.spec.ts', [
      "import { drop } from './_helper';",
      "readFileSync(new URL('./fixtures/one.svg', import.meta.url));",
      'const show = (n) => new URL(`./fixtures/shows/${n}.svg`, import.meta.url);',
      "await page.goto('/output?production=x');",
    ].join('\n')],
    ['e2e/_helper.ts', "export const drop = (p) => p.setInputFiles('e2e/fixtures/zips/' + name + '.zip');"],
    ['e2e/b.spec.ts', "import { drop } from './_helper';\nreadFileSync(join(dir, 'fixtures', name));"],
    ['e2e/c.spec.ts', [
      "// readFileSync('e2e/fixtures/one.svg') in a comment is not a read",
      "const kinds = ['fixtures', 'scoreboard'];",
      "readFileSync(new URL('../scripts/fixtures/feed.json', import.meta.url));",
      "await page.goto('/output-like');",
      "await page.goto('/docs/tutorials/x');",
    ].join('\n')],
    ['e2e/catalog/d.spec.ts', "readFileSync(new URL('../fixtures/one.svg', import.meta.url));"],
    ['e2e/j.spec.ts', "await page.goto('/join/studio');"],
    ['e2e/k.spec.ts', [
      "await page.setContent(`<p>it's\nmulti-line</p>`);",
      "const quote = /it's/;",
      "readFileSync(join(import.meta.dirname, 'fixtures/kept.svg'));",
      "readdirSync('e2e/fixtures/svg/');",
      "await request.get('/api/output?x=1');",
      "await page.goto(`${origin}/output#live`);",
    ].join('\n')],
  ]);
  const index = readerIndex(sources);
  const of = (file) => readersOf(file, index);
  assert.deepEqual(of('e2e/fixtures/one.svg'), { specs: ['a.spec.ts'], catalog: true, configured: false, configuredSpecs: [] });
  assert.deepEqual(of('e2e/fixtures/shows/intro.svg').specs, ['a.spec.ts'], 'a template names a prefix');
  assert.deepEqual(of('e2e/fixtures/zips/riverlight.zip').specs, ['a.spec.ts', 'b.spec.ts'], 'through the helper that reads it');
  assert.deepEqual(of('scripts/fixtures/feed.json').specs, ['c.spec.ts']);
  assert.deepEqual(of('output.html').specs, ['a.spec.ts', 'k.spec.ts'], '/output-like and /api/output are other routes');
  assert.deepEqual(of('docs.html').specs, [], '/docs/<page> is not docs.html');
  assert.deepEqual(of('join.html').specs, ['j.spec.ts'], 'a PATH_PAGES route keeps its segment');
  assert.deepEqual(of('e2e/fixtures/other.svg').specs, [], 'a path built at run time is not seen, and a word is not a path');
  // A multi-line template and an apostrophe in a regex do not throw the literal scan out of step.
  assert.deepEqual(of('e2e/fixtures/kept.svg').specs, ['k.spec.ts'], 'a literal without ./ resolves from its module too');
  assert.deepEqual(of('e2e/fixtures/svg/a.svg').specs, ['k.spec.ts']);
  assert.deepEqual(of('e2e/fixtures/svg-shows/a.svg').specs, [], 'a directory literal keeps its slash');
  assert.ok(!readersOf('output.html', readerIndex(new Map([['e2e/x.spec.ts', "request.get('/api/output?x=1')"]]))).specs.length, '/api/output is not /output');
  assert.ok(of('output.html').specs.includes('k.spec.ts'), 'a route after a template host');
  // A module the tokenizer cannot follow reads everything, rather than nothing.
  const broken = readerIndex(new Map([['e2e/z.spec.ts', 'const s = "unterminated']]));
  assert.deepEqual(broken.unread, ['e2e/z.spec.ts']);
  assert.deepEqual(readersOf('e2e/fixtures/anything.svg', broken).specs, ['z.spec.ts']);
});

test('ci05: the path pages the planner extends match the dev server routing', async () => {
  const routing = await import('./app-clean-url.mjs');
  assert.deepEqual(routing.PATH_PAGES.map((p) => p.slice(1)), PATH_ROUTE_PAGES);
  const short = {};
  for (const [prefix, page] of Object.entries(routing.SHORT_PATHS)) (short[page.slice(1)] ??= []).push(prefix.slice(1, -1));
  assert.deepEqual(short, SHORT_ROUTES);
});

test('ci05: join.html is read by a spec that opens the short /j/ link', () => {
  const index = readerIndex(new Map([['e2e/short.spec.ts', "await page.goto('/j/friday-night-live');"], ['e2e/other.spec.ts', "await page.goto('/jx/nothing');"]]));
  assert.deepEqual(readersOf('join.html', index).specs, ['short.spec.ts']);
});

test('ci05: output.html plans every spec that opens /output, not the one its header names', () => {
  assert.deepEqual(planFor(['output.html'], { readers: null, critical: [] }).specs, ['productions.spec.ts'], 'the defect: the header alone');
  const plan = planFor(['output.html'], { sprintFocus: true });
  const openers = ['output-boot-resilience', 'output-prepare', 'output-ready', 'output-typed-recovery', 'playout-adjust', 'productions'].map((s) => `${s}.spec.ts`);
  for (const s of openers) assert.ok(plan.specs.includes(s), s);
  assert.ok(plan.specs.length >= 9, `${plan.specs.length} specs`);
  assert.deepEqual(plan.readPlanned, ['output.html']);
  // Additive for every root page: the header selection is still all there.
  for (const page of ['terms.html', 'privacy.html', 'docs.html', 'join.html']) {
    const withReaders = planFor([page]).specs;
    for (const s of planFor([page], { readers: null }).specs) assert.ok(withReaders.includes(s), `${page}: ${s}`);
  }
});

test('ci05: a fixture read from disk plans its readers and keeps the escalation it had', () => {
  const nested = 'e2e/fixtures/fidelity-nested.svg';
  const before = planFor([nested], { sprintFocus: true, readers: null });
  assert.equal(before.focusApplied, true);
  assert.ok(!before.specs.includes('editor-fidelity-trim.spec.ts'), 'the defect: the shared-change set without its readers');
  const after = planFor([nested], { sprintFocus: true });
  assert.equal(after.focusApplied, true, 'still escalates: readers add, never replace');
  assert.equal(after.catalog, before.catalog);
  for (const s of [...before.specs, 'editor-fidelity-trim.spec.ts', 'editor-command-task.spec.ts']) assert.ok(after.specs.includes(s), s);

  // Under the ignored scripts/ a fixture planned nothing at all.
  const feed = 'scripts/fixtures/youtube/live-chat.json';
  assert.equal(planFor([feed], { readers: null }).mode, 'none', 'the defect');
  assert.deepEqual(planFor([feed]).specs, ['production-chat-intake.spec.ts']);

  // ci04's trap: the corpus ograf-parity reads from disk stays inside the catalog reach.
  const corpus = planFor(['e2e/fixtures/svg-corpus/illustrator-live-vote-band.svg'], { sprintFocus: true });
  assert.equal(corpus.catalog, true);
  assert.ok(corpus.specs.includes('import-svg-corpus.spec.ts'));
});

test('ci05: no file under e2e/fixtures plans nothing', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const files = readdirSync(join(root, 'e2e/fixtures'), { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => `${join(d.parentPath ?? d.path, d.name).slice(root.length).replaceAll('\\', '/').replace(/^\//, '')}`);
  assert.ok(files.length > 50, `${files.length} fixture files`);
  const index = checkoutReaders();
  assert.deepEqual(index.unread, [], 'every e2e module tokenises, so none is taken to read everything');
  // Markdown is documentation (IGNORE) unless a spec reads it, which the readers then plan.
  const silent = files.filter((f) => planFor([f], { sprintFocus: true, readers: index }).mode === 'none' && !f.endsWith('.md'));
  assert.deepEqual(silent, []);
});

test('ci05: a short regex locator selects its spec for the wording it matches', () => {
  const specs = new Map([
    ['save.spec.ts', "await page.getByRole('button', { name: /save/i }).click();"],
    ['ok.spec.ts', 'await expect(page.locator(".toast")).toHaveText(/^OK$/);'],
    ['code.spec.ts', "const t = s.replace(/\\s+/g, ' '); const n = /\\d+/.exec(s);"],
  ]);
  assert.deepEqual(specRegexes(specs.get('code.spec.ts')), [], 'a regex with no wording in it reads no copy');
  assert.deepEqual(specRegexes("expect(t).toHaveClass(/on/); expect(u).toHaveURL(/settings/); x.match(/[A-Za-z]{6,}/)"), [], 'a class, a URL or a character class is not wording');
  // The defect: the phrase path alone found nothing, because `save` is shorter than a distinctive phrase.
  assert.ok(!phraseMeets('save', 'save graphic'));
  assert.deepEqual(specsNaming({ kind: 'text', terms: ['Save graphic', 'Store graphic'] }, specs), ['save.spec.ts']);
  assert.deepEqual(specsNaming({ kind: 'text', terms: ['OK'] }, specs), ['ok.spec.ts']);
  assert.deepEqual(specsNaming({ kind: 'text', terms: ['Close'] }, specs), []);
  // A copy-only edit to a page keeps the readers that carry screenshot baselines, as it keeps such
  // covering specs; readers that only open the page are not re-run for wording alone.
  const page = planFor(['output.html'], { copyEdits: new Map([['output.html', { kind: 'text', terms: ['Waiting for cues'] }]]), specTexts: new Map(), baselined: ['output-ready.spec.ts'], critical: [] });
  assert.deepEqual(page.specs, ['output-ready.spec.ts']);
  // And through the planner: a copy-only edit plans the spec whose regex reads the old wording.
  const file = 'src/components/SaveBar.tsx';
  const plan = planFor([file], { copyEdits: new Map([[file, { kind: 'text', terms: ['Save graphic', 'Store graphic'] }]]), specTexts: specs, readers: null, critical: [] });
  assert.deepEqual(plan.specs, ['save.spec.ts']);
});

test('ci05: ESCALATES_WITH_HEADERS keeps a header from narrowing spaceKey.ts', () => {
  assert.ok(ESCALATES_WITH_HEADERS.some((r) => r.test('src/components/spaceKey.ts')));
  assert.ok(COVERAGE.some((c) => c.spec === 'editor-usability.spec.ts' && c.test('src/components/spaceKey.ts')), 'the header that used to narrow it is still there');
});

// ── cicd-followup cf12: the critical journeys on every product change (#1895) ──────────────
//
// THE RULE: a change with at least one product file (`isProductFile`) plans the `// critical:`
// specs beside its own selection; the plan is a set, so a journey already selected runs once, and
// `critical.added` is only what the rule put in. A change with no product file plans as before,
// and a full or shared-change plan already holds every journey (Rule K2).
test('cf12: a product change plans the critical journeys beside its own selection, each once', () => {
  // Ten from ci07, plus ograf-lifecycle and output-font-hold since cf12 (ci11's faults F4 and F5),
  // and save-smoke since #2036 (ci11's faults F2 and F3).
  assert.equal(CRITICAL.length, 13, 'the thirteen critical journeys');
  for (const s of ['ograf-lifecycle.spec.ts', 'output-font-hold.spec.ts', 'save-smoke.spec.ts']) assert.ok(CRITICAL.includes(s), s);
  for (const s of CRITICAL) assert.ok(FOCUS.includes(s), `${s} is in the shared-change set too`);
  const coverage = [{ spec: 'own.spec.ts', test: (f) => f === 'src/a.ts' }, { spec: 'cross-tab.spec.ts', test: (f) => f === 'src/b.ts' }];
  const critical = ['cross-tab.spec.ts', 'flows.spec.ts'];
  const plan = planFor(['src/a.ts'], { coverage, critical, readers: null, traced: null });
  assert.equal(plan.mode, 'subset');
  assert.deepEqual(plan.specs, ['cross-tab.spec.ts', 'flows.spec.ts', 'own.spec.ts']);
  assert.deepEqual(plan.critical, { product: true, added: ['cross-tab.spec.ts', 'flows.spec.ts'] });
  // A journey the change already selects is not added again: it is in the plan once.
  const both = planFor(['src/a.ts', 'src/b.ts'], { coverage, critical, readers: null, traced: null });
  assert.deepEqual(both.specs, ['cross-tab.spec.ts', 'flows.spec.ts', 'own.spec.ts']);
  assert.deepEqual(both.critical.added, ['flows.spec.ts']);
  // A journey no longer on disk is never planned.
  assert.deepEqual(planFor(['src/a.ts'], { coverage, critical, readers: null, traced: null, specsOnDisk: ['own.spec.ts', 'cross-tab.spec.ts'] }).critical.added, ['cross-tab.spec.ts']);
  // The real headers: a mapped product file plans every journey, and the plan has no duplicate.
  const real = planFor(['src/legal.css']);
  for (const s of CRITICAL) assert.ok(real.specs.includes(s), s);
  assert.equal(new Set(real.specs).size, real.specs.length);
  // A copy-only product edit is still a product change.
  const copy = planFor(['src/a.ts'], { coverage, critical, readers: null, traced: null, copyEdits: new Map([['src/a.ts', { kind: 'text', terms: ['nothing names this'] }]]), specTexts: new Map() });
  assert.deepEqual(copy.specs, critical);
});

test('cf12: a change with no product file plans no critical journey, and an escalation already holds them', () => {
  for (const file of ['docs/VERIFICATION.md', 'docs/GOALS.md', 'e2e/legal.spec.ts', 'scripts/fixtures/youtube/live-chat.json', 'cli/src/index.ts', '.github/workflows/ci.yml', 'supabase/migrations/0001_x.sql']) {
    const plan = planFor([file]);
    assert.equal(plan.critical.product, false, file);
    assert.deepEqual(plan.critical.added, [], file);
  }
  assert.equal(planFor(['e2e/legal.spec.ts']).specs.join(), 'legal.spec.ts', 'an edited spec runs itself alone');
  // A module the dev server loads is run by the app under test, so it is product even under scripts/.
  const plugin = planFor(['scripts/dataDevPlugin.mjs'], { devServer: new Set(['scripts/dataDevPlugin.mjs']) });
  assert.equal(plugin.critical.product, true);
  for (const s of CRITICAL) assert.ok(plugin.specs.includes(s), s);
  // A shared-change escalation already plans every journey; the rule adds nothing to it.
  const shared = planFor(['src/brand-new-area/thing.ts'], { sprintFocus: true });
  assert.equal(shared.focusApplied, true);
  assert.deepEqual(shared.critical, { product: true, added: [] });
  for (const s of CRITICAL) assert.ok(shared.specs.includes(s), s);
  // A full plan runs everything and adds nothing.
  assert.deepEqual(planFor(['src/brand-new-area/thing.ts']).critical.added, []);
});

test('cf12: isProductFile is the app the offline suite can observe', () => {
  for (const f of ['src/legal.css', 'api/output/assets.ts', 'public/docs/svg-drop.png', 'output.html', 'package.json', 'vite.config.ts']) assert.ok(isProductFile(f), f);
  for (const f of ['e2e/legal.spec.ts', 'e2e/_helpers.ts', 'scripts/e2e-affected.mjs', 'docs/GOALS.md', 'docs/whats-new/2026-10-08.md', 'README.md', 'cli/src/index.ts', 'benchmarks/agent/x.json', '.claude-plugin/marketplace.json', 'playwright.config.ts', 'playwright.live.config.ts']) assert.ok(!isProductFile(f), f);
});

test('cf12: criticalCost prices only the journeys still in the blocking shards', () => {
  const table = { minutes: { 'a.spec.ts': 2, 'b.spec.ts': 1.5, 'own.spec.ts': 1 }, overhead: {}, source: {} };
  const cost = criticalCost({ product: true, added: ['a.spec.ts', 'b.spec.ts', 'gone.spec.ts'] }, ['a.spec.ts', 'b.spec.ts', 'own.spec.ts'], table);
  assert.deepEqual(cost.added, ['a.spec.ts', 'b.spec.ts'], 'a quarantined journey left the shards and costs nothing here');
  assert.equal(cost.addedMinutes, 3.5);
  assert.equal(cost.planMinutes, 4.5);
  assert.equal(cost.shardsWithout, 1);
  assert.equal(criticalCost({ product: true, added: ['a.spec.ts'] }, ['a.spec.ts'], table).shardsWithout, 0, 'without the journeys the plan would have run no shard');
  assert.deepEqual(criticalCost(undefined, [], table), { product: false, added: [], addedMinutes: 0, planMinutes: 0, shardsWithout: null });
});

// ── cicd-followup cf11: the reader rule for module URLs and CORE files (#1921) ───────────────
//
// THE RULE: a spec that imports a module by its dev-server URL (`import('/src/x.ts')` inside
// `page.evaluate`) or by an extensionless path in Node (`'../src/x'`) reads that module, so a
// change to it plans the spec. A CORE file keeps its readers beside the shared-change set, except
// the app shell (app.html), which every spec opens. Each case fails on the planner before cf11.
test('cf11: a module URL or an extensionless import names the module it loads', () => {
  const index = readerIndex(new Map([
    ['e2e/a.spec.ts', "await page.evaluate(async () => (await import('/src/store/videoProjectStore.ts')).useVideoProjectStore.getState());"],
    ['e2e/b.spec.ts', 'const m = await import(`/src/backend/sync.ts?t=${Date.now()}`);'],
    ['e2e/c.spec.ts', "import type { Cue } from '../src/control/playoutProtocol';"],
    ['e2e/d.spec.ts', 'const m = await import(`/src/templates/${name}.ts`);'],
    ['e2e/_h.ts', "export const load = (page) => page.evaluate(() => import('/src/format/formatCode.ts'));"],
    ['e2e/e.spec.ts', "import { load } from './_h';"],
    ['e2e/f.spec.ts', "const m = await page.evaluate((n) => import('/src/packs/' + n + '.ts'), name);"],
    ['e2e/g.spec.ts', "import { cue } from '../src/control/cueAdjust.js';"],
  ]));
  const of = (file) => readersOf(file, index).specs;
  assert.deepEqual(of('src/store/videoProjectStore.ts'), ['a.spec.ts']);
  assert.deepEqual(of('src/backend/sync.ts'), ['b.spec.ts'], 'a query cut from a template still names the file');
  assert.deepEqual(of('src/backend/sync.tsx'), [], 'and not a longer name');
  assert.deepEqual(of('src/control/playoutProtocol.ts'), ['c.spec.ts']);
  assert.deepEqual(of('src/control/playoutProtocol.css'), [], 'only a module extension completes an import');
  assert.deepEqual(of('src/templates/news/lower.ts'), ['d.spec.ts'], 'a URL cut at ${ names a prefix');
  assert.deepEqual(of('src/format/formatCode.ts'), ['e.spec.ts'], 'through the helper that loads it');
  assert.deepEqual(of('src/packs/news.ts'), ['f.spec.ts'], 'a URL folder joined to a name is a prefix');
  assert.deepEqual(of('src/control/cueAdjust.ts'), ['g.spec.ts'], 'a .js specifier names its .ts module');
});

test('cf11: a CORE file plans the specs that load it, beside the shared-change set', () => {
  const store = 'src/store/videoProjectStore.ts';
  const before = planFor([store], { sprintFocus: true, readers: null });
  assert.ok(!before.specs.includes('video-hyperframes.spec.ts'), 'the defect: the shared-change set without its readers');
  const after = planFor([store], { sprintFocus: true });
  assert.equal(after.focusApplied, true, 'still escalates: readers add, never replace');
  for (const s of [...before.specs, 'video-hyperframes.spec.ts', 'video-project.spec.ts']) assert.ok(after.specs.includes(s), s);
  assert.ok(after.readPlanned.includes(store));
  // A preview module every export reads: the specs that import it by URL join the plan.
  const compose = planFor(['src/preview/composeDocument.ts'], { sprintFocus: true });
  assert.ok(compose.readPlanned.includes('src/preview/composeDocument.ts'));
  assert.ok(compose.specs.length > planFor(['src/preview/composeDocument.ts'], { sprintFocus: true, readers: null }).specs.length);
  // The bound: app.html's readers are the whole suite, so it plans the shared-change set as before.
  const shell = planFor(['app.html'], { sprintFocus: true });
  assert.equal(shell.focusApplied, true);
  assert.deepEqual(shell.readPlanned, []);
  assert.deepEqual(shell.specs, planFor(['app.html'], { sprintFocus: true, readers: null }).specs);
});

test('cf11: every module URL a spec loads names a file or folder in this checkout', () => {
  // A module that moved leaves its readers naming nothing, so a change to it plans none of them.
  // Failing here keeps that information complete instead of letting the selection narrow silently.
  const root = fileURLToPath(new URL('..', import.meta.url));
  const missing = [];
  for (const [from, refs] of checkoutReaders().refs) {
    for (const ref of refs) {
      if (!ref.path.startsWith('src/') || ref.prefix) continue;
      const stem = ref.path.replace(/\.js$/, '');
      const candidates = [ref.path, ...['.ts', '.tsx', '.mjs', '.js', '.jsx'].map((e) => stem + e)];
      if (!candidates.some((f) => existsSync(join(root, f)))) missing.push(`${from}: ${ref.path}`);
    }
  }
  assert.deepEqual([...new Set(missing)], []);
});
