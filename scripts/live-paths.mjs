// gate: none - scripts/live-paths.test.mjs asserts all of this in the build; run it yourself to see the paths
// guards: src/**, companion-module/src/**, api/**, public/fonts/**, scripts/live-paths.json
// measures: none - it prints what it found, and the test names paths that must be there
//
// THE PATHS AN OPEN PAGE STILL ASKS THE SITE FOR (#756; docs/work-specs/live-safe-migrations/spec.md
// L11 and AC-14).
//
// A page open for a show keeps its own code, but `/panel.json`, `/version.json`, `/fonts/*` and the
// `/api` routes are answered by the newest deploy. Removing one breaks a page that is on air the
// moment the pull request lands. scripts/live-paths.json records every path a live page has asked for
// on main, and the build (scripts/live-paths.test.mjs) refuses a branch that stops answering one.
//
// What those routes must still answer is scripts/live-requests.test.mjs.
//
//   npm run check:live-paths              # print the paths, and what is wrong
//   npm run check:live-paths -- --write   # record a path a live page now asks for
//
// TO REMOVE A PATH: stop using it, land that, wait 14 days. Then remove it and move its line in the
// record from `paths` to `removed` as `{ "path": "/x", "unusedSince": "<commit on main>" }`. The build
// then asks which versions are still open (`pathProof` in scripts/cleanup-proof.mjs) and refuses while
// one is older. A font file is never removed: a frame on air fetches it when its text first uses it.
//
// Node builtins only.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { pathProof, productionCommit, readRunningVersions, repository } from './cleanup-proof.mjs';
import { NOT_LIVE, ROOT, apiHandler, checkoutTree, clientReach, scanSource } from './live-surface.mjs';

export const RECORD = 'scripts/live-paths.json';
const FONTS = 'public/fonts';
/** Files the build writes: what writes each, and where the site's build runs it. */
const WRITTEN = {
  '/panel.json': { by: 'scripts/panelBackendPlugin.mjs', in: 'vite.config.ts', run: /^\s*panelBackendPlugin\(\)/m },
  '/version.json': { by: 'scripts/write-version.mjs', in: 'package.json', run: /"build:vercel":[^\n]*\bscripts\/write-version\.mjs\b/ },
};
/** The pages that stay open for a show, by the address they are opened at, and the usage counts the
 *  app itself sends, outside the code LIVE_CLIENTS reach. */
const ALWAYS = ['/app', '/output', '/bridge', '/api/events'];

/** Whether the site built from `tree` answers `path`. */
export function answers({ read }, path) {
  const written = WRITTEN[path];
  if (written) return read(written.by) !== null && written.run.test(read(written.in) ?? '');
  if (!path.startsWith('/api/')) {
    const page = `${path.slice(1)}.html`;
    return read(page) !== null && new RegExp(`^\\s*[\\w'-]+: '${page}'`, 'm').test(read('vite.config.ts') ?? '');
  }
  const handler = apiHandler(path.slice('/api/'.length), read);
  if (!handler?.endsWith('/[...path].ts')) return handler !== null;
  // A catch-all answers the segments its own table routes: `patch: {`. A colon the scan blanked is
  // inside a comment or a string.
  const segment = path.slice(`/${handler}`.length - '[...path].ts'.length).split('/')[0];
  const text = read(handler);
  const { masked } = scanSource(text);
  return [...text.matchAll(new RegExp(`[{,]\\s*(?:${segment}|'${segment}')\\s*:\\s*\\{`, 'g'))].some((m) => masked[m.index + m[0].lastIndexOf(':')] === ':');
}

/** The paths the live pages of `tree` ask the site for and it answers. Fonts are kept apart. */
export function livePaths(tree) {
  const found = new Set(ALWAYS.filter((path) => answers(tree, path)));
  for (const { value } of clientReach(tree).strings) {
    for (const [path] of value.matchAll(/(?<![\w.])\/(?:api\/[\w-]+(?:\/[\w-]+)*|[\w-]+\.json)(?![\w.])/g)) {
      if (!NOT_LIVE.some((dir) => path.startsWith(`/${dir}`)) && answers(tree, path)) found.add(path);
    }
  }
  return [...found].sort();
}

const fontsIn = ({ list }) => list(FONTS).map((f) => f.slice('public'.length)).sort();
const minus = (a, b) => a.filter((x) => !b.includes(x));

/** What is wrong with the record beside what the checkout answers, as lines. `base` is main's. */
export function pathProblems(tree, record, base) {
  const problems = [];
  const removed = record.removed.map((r) => r.path);
  const unrecorded = [...minus(livePaths(tree), record.paths), ...minus(fontsIn(tree), record.fonts)];
  if (unrecorded.length) problems.push(`live pages use ${unrecorded.join(', ')}, which ${RECORD} does not record: run \`npm run check:live-paths -- --write\` and commit it`);
  const fonts = [...new Set([...record.fonts, ...base.fonts])].filter((f) => tree.read(`public${f}`) === null);
  if (fonts.length) problems.push(`${fonts.join(', ')} is gone: a frame on air fetches its font when the text first uses it, so a font file is never removed or renamed`);
  const silent = record.paths.filter((p) => !answers(tree, p));
  if (silent.length) problems.push(`the site would no longer answer ${silent.join(', ')}, which an open page may still ask for. To remove a path, see the top of scripts/live-paths.mjs`);
  const lost = [...minus(minus(base.paths, record.paths), removed), ...minus(base.fonts, record.fonts), ...minus(base.removed.map((r) => r.path), [...removed, ...record.paths])];
  if (lost.length) problems.push(`${RECORD} lacks ${lost.join(', ')}, which main records: merge main, or see the top of scripts/live-paths.mjs to remove a path`);
  return problems;
}

/** The removals this branch adds to main's. */
export const newRemovals = (record, base) => record.removed.filter((r) => !base.removed.some((b) => b.path === r.path && b.unusedSince === r.unusedSince));

const EMPTY = { paths: [], fonts: [], removed: [] };
export const readPathRecord = (root = ROOT) => ({ ...EMPTY, ...JSON.parse(readFileSync(join(root, RECORD), 'utf8')) });

/** `file` as main records it; `empty` when main predates it. Throws when main cannot be read. */
export function mainRecord(file, empty, root = ROOT) {
  const git = (...args) => {
    const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) throw new Error(`cannot read origin/main's ${file}: fetch origin main`);
    return r.stdout;
  };
  return git('ls-tree', '--name-only', 'origin/main', '--', file).trim() ? { ...empty, ...JSON.parse(git('show', `origin/main:${file}`)) } : empty;
}

/** Why each declared removal, `{ path, unusedSince }`, may not land yet. Asks the network only when there is one. */
export async function removalProblems(removals, root = ROOT) {
  if (!removals.length) return [];
  const problems = [];
  const repo = repository(root);
  const row = await readRunningVersions();
  const serving = await productionCommit().then((commit) => ({ commit }), (error) => ({ error: error.message }));
  for (const { path, unusedSince } of removals) {
    for (const { check, why } of pathProof({ path, since: unusedSince }, { repo, row, serving })) problems.push(`${path} may not go yet (${check}): ${why}`);
  }
  return problems;
}

/** Everything that refuses this checkout. */
export async function checkLivePaths(root = ROOT) {
  const record = readPathRecord(root);
  const base = mainRecord(RECORD, EMPTY, root);
  return [...pathProblems(checkoutTree(root), record, base), ...await removalProblems(newRemovals(record, base), root)];
}

async function main(argv) {
  if (argv.includes('--write')) {
    const tree = checkoutTree();
    let record = EMPTY;
    try { record = readPathRecord(); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    const union = (a, b) => [...new Set([...a, ...b])].sort();
    writeFileSync(join(ROOT, RECORD), `${JSON.stringify({ paths: union(record.paths, livePaths(tree)), fonts: union(record.fonts, fontsIn(tree)), removed: record.removed }, null, 2)}\n`);
    console.log(`wrote ${RECORD}`);
    return 0;
  }
  const { paths, fonts } = readPathRecord();
  console.log(`Paths and routes an open page may ask the site for:\n  ${paths.join('\n  ')}\n  and ${fonts.length} files under /fonts/`);
  const problems = await checkLivePaths();
  for (const p of problems) console.error(`\nlive-paths: ${p}`);
  return problems.length ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
