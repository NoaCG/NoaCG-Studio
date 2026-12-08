// guards: .github/workflows/ci.yml, package.json, e2e/catalog-baseline.json
// Every file a catalog job in CI runs must raise the catalog run when it changes (#3280).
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
// The offline setup modules (e2e-workers, jobs-store, command-match, ...) are loaded by the catalog
// config too, but a fault in one breaks every offline spec at setup, so the planner runs the
// critical journeys for them instead (#1334). They are held to that: selected, not `none`.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { importClosure, planFor, suiteSetupModules } from './e2e-affected.mjs';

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

/** The `run:` commands of every job that reads the plan's catalog flag. */
function catalogJobCommands(workflow) {
  const lines = workflow.split('\n');
  const jobs = [];
  for (const line of lines.slice(lines.findIndex((l) => /^jobs:\s*$/.test(l)) + 1)) {
    if (/^ {2}[\w-]+:\s*$/.test(line)) jobs.push([]);
    else jobs.at(-1)?.push(line);
  }
  const commands = [];
  // Anywhere in the job, so a block-scalar `if:` or a step-level one counts too.
  for (const body of jobs.filter((b) => b.some((l) => /needs\.plan\.outputs\.catalog\b/.test(l)))) {
    for (let i = 0; i < body.length; i++) {
      const run = /^(\s*)(?:- )?run:\s*(.*)$/.exec(body[i]);
      if (!run) continue;
      if (!/^[|>]/.test(run[2])) {
        commands.push(run[2]);
        continue;
      }
      // A block scalar: every following line indented deeper than `run:` belongs to it.
      const indent = run[1].length;
      while (i + 1 < body.length && (body[i + 1].trim() === '' || /^\s*/.exec(body[i + 1])[0].length > indent)) commands.push(body[++i]);
    }
  }
  return commands;
}

/** The repo files a command runs: `npm run <name>` through package.json, then every script or config path. */
function filesRun(command, scripts, seen = new Set()) {
  const files = new Set();
  for (const m of command.matchAll(/\bnpm run (?:-s |--silent )?([\w:.-]+)/g)) {
    if (seen.has(m[1]) || !scripts[m[1]]) continue;
    seen.add(m[1]);
    for (const f of filesRun(scripts[m[1]], scripts, seen)) files.add(f);
  }
  for (const m of command.matchAll(/(?:^|[\s='"])(?:\.\/)?((?:scripts|e2e)\/[\w./-]+\.(?:mjs|cjs|js|ts)|playwright[\w.-]*\.config\.ts)\b/g)) files.add(m[1]);
  return files;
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
