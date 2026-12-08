// Every file a catalog job in CI runs must raise the catalog run when it changes (#3280).
//
// The catalog jobs in .github/workflows/ci.yml run only when the plan sets `catalog`. A script one
// of them runs, or a file such a script reads, that the planner does not tie to that flag can
// change without the gate that runs it: scripts/check-catalog-emit.mjs, the job's first step,
// planned no run at all until #3280. This test reads the job list from ci.yml, so a script added to
// a catalog job is checked the day it is added.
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
const read = (file) => {
  try {
    return readFileSync(join(ROOT, file), 'utf8');
  } catch {
    return null;
  }
};

/** The `run:` commands of each job whose `if:` reads the plan's catalog flag, by job id. */
function catalogJobCommands(workflow) {
  const lines = workflow.split('\n');
  const start = lines.findIndex((l) => /^jobs:\s*$/.test(l));
  const jobs = new Map();
  let job = null;
  for (let i = start + 1; i < lines.length; i++) {
    const header = /^ {2}([\w-]+):\s*$/.exec(lines[i]);
    if (header) {
      job = { id: header[1], lines: [] };
      jobs.set(job.id, job);
    } else if (job) job.lines.push(lines[i]);
  }
  const out = new Map();
  for (const { id, lines: body } of jobs.values()) {
    if (!body.some((l) => /^ {4}if:.*needs\.plan\.outputs\.catalog\b/.test(l))) continue;
    const commands = [];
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
    out.set(id, commands);
  }
  return out;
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

/** A file's imports, the files it names by quoted path (a config's reporter and globalSetup), and the files it reads through `new URL(..., import.meta.url)`, followed through. */
function loads(root) {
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

/** Every file a catalog job loads that changing would not raise the catalog run, and the offline setup modules left unselected. */
function unraised(workflow, scripts, loadsOf = loads) {
  const offline = suiteSetupModules(read).offline;
  const loaded = new Set();
  for (const commands of catalogJobCommands(workflow).values()) {
    for (const command of commands) for (const root of filesRun(command, scripts)) for (const f of loadsOf(root)) loaded.add(f);
  }
  const missing = [];
  for (const file of loaded) {
    const plan = planFor([file]);
    if (offline.has(file) ? plan.mode === 'none' : !plan.catalog) missing.push(file);
  }
  return { loaded, missing };
}

const workflow = read('.github/workflows/ci.yml');
const scripts = JSON.parse(read('package.json')).scripts;

test('the catalog job in ci.yml is found, with both of its steps', () => {
  // Without this the test below could pass by reading nothing.
  const jobs = catalogJobCommands(workflow);
  assert.ok(jobs.size > 0, 'no job in ci.yml is gated on needs.plan.outputs.catalog');
  const files = new Set([...jobs.values()].flat().flatMap((c) => [...filesRun(c, scripts)]));
  assert.ok(files.has('scripts/check-catalog-emit.mjs'), [...files].join(', '));
  assert.ok(files.has('playwright.catalog.config.ts'), [...files].join(', '));
});

test('every file a catalog job runs raises the catalog run when it changes', () => {
  const { loaded, missing } = unraised(workflow, scripts);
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
  // A file that is not on disk has no imports to follow: read it as itself, the shape of a new gate script.
  const loadsOf = (root) => (root === 'scripts/new-catalog-gate.mjs' ? new Set([root]) : loads(root));
  assert.deepEqual(unraised(added, scripts, loadsOf).missing, ['scripts/new-catalog-gate.mjs']);
});
