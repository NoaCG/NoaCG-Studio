#!/usr/bin/env node
// gate: build
// guards: *
//
// Refuse tracked files that nobody meant to commit: an unexpected entry at the repo ROOT, a
// path segment that is really a mistyped command-line flag, a picture under docs/ or
// benchmarks/, or two modules a Mac or Windows cannot tell apart.
//
// Why this exists. On 2026-08-09 a sweep was invoked as `node scripts/l3-sweep.mjs --category
// lower-third`. That script takes POSITIONAL arguments, so `--category` became its output
// directory: it created one with that literal name, wrote 90 screenshots into it, and a
// `git add -A` in an unrelated commit carried all of them onto `main`. Nothing referenced them,
// every gate stayed green, and it was found two merges later by reading a diff during handoff.
//
// The specific cause is fixed where it happened (`scripts/out-dir.mjs`, used by every script
// that takes an out-dir). This is the layer under that: it does not care WHICH tool produced a
// stray file or which flag was mistyped, only that something is tracked which should not be. The
// two shapes below are the ones that cost real time, and both are cheap to state exactly.
//
// The third shape is the same mistake at scale. By 2026-10-11 nearly 1,500 screenshots, frames
// and clips (87 MB) had been committed under docs/ and benchmarks/ as proof of work, about 500 of
// them in ten days, and every fork and every new worktree downloaded them. They moved to a local
// archive and .gitignore now keeps new ones on the machine that made them; this refuses one
// added anyway, with `git add -f` or from a checkout whose ignore rules differ in case
// (docs/work-specs/repo-pictures/spec.md).
//
// It is a hard gate rather than a report because the failure is invisible by nature - junk at the
// root breaks nothing, so nothing else will ever complain about it, and it propagates into every
// worktree created afterwards.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { measured } from './measured.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Every entry allowed at the top level, as of 2026-08-09.
 *
 * Deliberately a LIST rather than a pattern. A new top-level directory is a real architectural
 * decision - it changes what the repo IS - and about twice a year is the honest rate. Adding a
 * line here is the right amount of friction for that, and the wrong amount for anything else,
 * which is exactly the discrimination this gate exists to make. Keep it sorted.
 */
export const ALLOWED_ROOT_ENTRIES = new Set([
  // `.claude-plugin/` holds ONLY marketplace.json - the Claude Code plugin marketplace entries for
  // the `noacg` plugin under cli/plugin/ and the optional `noacg-mcp` plugin under cli/plugin-mcp/
  // (docs/AGENT_CLI.md "Distribution"). The marketplace manifest has to sit at the repository root
  // for `claude plugin marketplace add NoaCG/NoaCG-Studio` to find it; the plugins stay under cli/.
  '.agent-workflows', '.agents', '.claude', '.claude-plugin', '.codex', '.dependency-cruiser.cjs', '.env.bench',
  '.env.example', '.gitattributes', '.github', '.gitignore', '.nvmrc', 'AGENTS.md', 'CLAUDE.md',
  // The three community health files an open source project is expected to carry. GitHub reads
  // them from the repository root (or from `.github/`, which this repo reserves for workflows), so
  // no other location works: a CONTRIBUTING.md elsewhere never appears in the "new issue" and
  // "open a pull request" prompts, and SECURITY.md elsewhere never fills the Security tab.
  'CODE_OF_CONDUCT.md', 'CONTRIBUTING.md', 'SECURITY.md',
  // The public roadmap, generated from docs/GOALS.md by scripts/roadmap.mjs: the root is where a
  // visitor on GitHub looks for it.
  'ROADMAP.md',
  'LICENSE',
  // `agents/` holds Claude Managed Agents definitions in the layout `ant apply` reads (one folder
  // per agent: agent.md, environment.yaml, the claude-lock files the sync writes), synced by
  // scripts/harness-agent-sync.mjs (docs/work-specs/noacg-harness/spec.md D1).
  'agents',
  'NoaCG-Brand-Kit', 'README.md', 'api', 'app.html', 'benchmarks', 'bridge.html', 'cli',
  // `contracts/` is the rule store the loaded contracts are compiled from (docs/WORKFLOW_ARCHITECTURE.md
  // §2): one rule per file, one record per incident, neither loaded into a session.
  'contracts', 'docs',
  // `companion-module/` is the Bitfocus Companion module (hardware panels, docs/work-specs/
  // hardware-panel-control/): MIT, its own package.json and yarn lockfile, outside the app's lint,
  // typecheck and build, and copied into Bitfocus's repository when published. Its own
  // `yarn test` and `yarn lint` cover it.
  'companion-module',
  // `creator/` is NoaCG Creator, the desktop window (docs/work-specs/creator/): its own package.json
  // and lockfile, outside the app's build. creator.yml runs its tests.
  'creator',
  'docs.html', 'tools.html', 'e2e',
  'eslint.config.js', 'index.html', 'join.html', 'ograf.html', 'output.html', 'package-lock.json',
  'package.json', 'packs', 'player-host', 'playwright.catalog.config.ts', 'playwright.config.ts', 'playwright.engines.config.ts',
  'playwright.live.config.ts',
  // The deployed site's own tiny suite (playwright.production.config.ts): it points a browser at
  // https://noacg.studio rather than at anything local, which is a tier the three configs above
  // cannot cover, so it sits beside them rather than inside e2e/.
  'playwright.production.config.ts',
  // The election endurance run's one long walk (E8.1b), started only by endurance.yml's script.
  'playwright.endurance.config.ts',
  // Timing instruments (e2e/instruments/, issue #2089): the live config pointed at a folder no
  // suite runs, started by hand or by hosted-latency.yml's `spec` dispatch.
  'playwright.instrument.config.ts',
  'agents.html', 'casparcg.html', 'sofie.html', 'obs-scoreboard.html', 'compare', 'compare.html', 'privacy.html', 'public', 're-design', 'render-worker', 'roadmap.html', 'scripts', 'src',
  'supabase', 'svg-templates.html', 'templates.html', 'terms.html', 'tsconfig.api.json', 'tsconfig.json', 'vercel.json', 'vite.config.ts', 'whats-new.html', 'changelog.html',
]);

// `firstTour.ts` beside `FirstTour.tsx`: where the disk ignores case (macOS, Windows), an import of
// './FirstTour' finds the first of them and the build fails, while Linux, and so every check here, is green.
const MODULE = /\.(?:[cm]?[jt]s|[jt]sx)$/;

const PICTURE = /\.(png|jpe?g|webp|gif|avif|webm|mp4|mov)$/i;

/** The pictures that may be tracked under docs/ and benchmarks/. Keep in step with the
 *  exceptions in .gitignore. */
export const KEPT_PICTURES = [
  // The README's two pictures: GitHub renders them on the repository's front page.
  /^docs\/images\/(browse|playout)\.png$/,
  // The tutorial examples' previews: the examples are handed to users (docs.html, tools.html).
  // A pack's frames/ is captured per run and stays untracked (.gitignore says why).
  /^docs\/tutorials\/(?!.*\/frames\/).+\.png$/i,
  // The creative benchmark's reference images, read by scripts/creative-pilot-bench.mjs.
  /^benchmarks\/creative\/v1\/references\/[^/]+\.png$/i,
];

/** Tracked paths, one per line, from git itself rather than a directory walk - the question is
 *  "what is COMMITTED", and a walk would also see ignored and untracked files. */
export function trackedPaths(cwd = repoRoot) {
  return execFileSync('git', ['ls-files', '-z'], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true })
    .split('\0')
    .filter(Boolean);
}

export function treeShapeProblems(paths, allowed = ALLOWED_ROOT_ENTRIES) {
  const problems = [];
  const unexpectedRoots = new Map();
  const flagSegments = new Map();
  const pictures = [];
  const modules = new Map();
  const sameButCase = [];

  for (const file of paths) {
    const segments = file.split('/');
    if (!allowed.has(segments[0])) {
      unexpectedRoots.set(segments[0], (unexpectedRoots.get(segments[0]) ?? 0) + 1);
    }
    // A path segment starting with `-` is a mistyped flag wherever it appears, not only at the
    // root: the same mistake inside scripts/ or benchmarks/ would pass the allowlist above.
    const flagged = segments.find((segment) => segment.startsWith('-'));
    if (flagged) flagSegments.set(flagged, (flagSegments.get(flagged) ?? 0) + 1);
    if (MODULE.test(file)) {
      const name = file.replace(MODULE, '');
      const other = modules.get(name.toLowerCase());
      if (other && other.replace(MODULE, '') !== name) sameButCase.push([other, file]);
      modules.set(name.toLowerCase(), file);
    }
    if ((segments[0] === 'docs' || segments[0] === 'benchmarks') && PICTURE.test(file)
      && !KEPT_PICTURES.some((kept) => kept.test(file))) pictures.push(file);
  }

  for (const [entry, count] of [...unexpectedRoots].sort()) {
    problems.push(`unexpected top-level entry "${entry}" (${count} tracked file(s))`);
  }
  for (const [segment, count] of [...flagSegments].sort()) {
    problems.push(`path segment "${segment}" looks like a command-line flag (${count} tracked file(s))`);
  }
  for (const file of pictures.sort()) {
    problems.push(`picture under docs/ or benchmarks/ "${file}" - keep it on your machine, describe it in words`);
  }
  for (const [one, other] of sameButCase) {
    problems.push(`"${one}" and "${other}" differ only in case - a Mac or Windows imports the wrong one; rename one`);
  }
  return problems;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const paths = trackedPaths();
  measured(paths.length, 'tracked paths');
  const problems = treeShapeProblems(paths);
  if (!problems.length) {
    console.log('Tree shape OK - no unexpected top-level entries, no flag-shaped path segments, no pictures under docs/ or benchmarks/, no modules that differ only in case.');
  } else {
    for (const problem of problems) console.error(`  x ${problem}`);
    console.error(
      `\n${problems.length} problem(s). Either the files should not be committed - delete them and `
      + 'check which tool wrote them - or the entry is a deliberate new part of the repo, in which '
      + 'case add it to ALLOWED_ROOT_ENTRIES in scripts/check-tree-shape.mjs. A picture leaves the '
      + 'commit with `git rm --cached <path>` and stays on disk, ignored; only a picture users or a '
      + 'script actually read belongs in KEPT_PICTURES.',
    );
    process.exit(1);
  }
}
