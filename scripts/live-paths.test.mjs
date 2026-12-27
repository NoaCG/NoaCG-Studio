// guards: src/**, companion-module/src/**, api/**, public/fonts/**, output.html, bridge.html, app.html, scripts/live-paths.json, scripts/cleanup-proof.mjs, scripts/live-surface.mjs, scripts/panelBackendPlugin.mjs, scripts/write-version.mjs, vite.config.ts, package.json
//
// AC-14 of docs/work-specs/live-safe-migrations/spec.md: what an open page asks the site for is still
// answered. The checkout is judged for real; each way to break it is shown on a changed copy.
import assert from 'node:assert/strict';
import test from 'node:test';

import { answers, checkLivePaths, newRemovals, pathProblems, readPathRecord } from './live-paths.mjs';
import { checkoutTree } from './live-surface.mjs';

const tree = checkoutTree();
const record = readPathRecord();
/** The checkout with some files changed, or gone (null). */
const changed = (files) => ({
  read: (f) => (f in files ? files[f] : tree.read(f)),
  list: (dir) => tree.list(dir).filter((f) => files[f] !== null),
});
const without = (path) => ({ ...record, paths: record.paths.filter((p) => p !== path) });

test('this branch still answers every path an open page may ask for', async () => {
  assert.deepEqual(await checkLivePaths(), []);
});

test('the record holds what the spec names, and no editor AI route', () => {
  for (const path of ['/output', '/bridge', '/panel.json', '/version.json', '/api/events', '/api/data/state', '/api/data/patch']) assert.ok(record.paths.includes(path), path);
  assert.ok(record.fonts.includes('/fonts/inter.woff2'));
  assert.deepEqual(record.paths.filter((p) => p.startsWith('/api/ai/')), []);
});

test('a font removed or renamed is refused, also when its line leaves the record', () => {
  const gone = changed({ 'public/fonts/inter.woff2': null });
  assert.match(pathProblems(gone, record, record).join('\n'), /inter\.woff2 is gone/);
  const quiet = { ...record, fonts: record.fonts.filter((f) => f !== '/fonts/inter.woff2'), removed: [{ path: '/fonts/inter.woff2', unusedSince: 'abc1234' }] };
  assert.match(pathProblems(gone, quiet, record).join('\n'), /inter\.woff2 is gone/);
});

test('a page, a written file, a route or one segment of a catch-all that stops answering is refused', () => {
  const data = 'api/data/[...path].ts';
  /** One file with a line of it changed. */
  const edit = (file, from, to) => {
    const text = tree.read(file);
    assert.ok(text.includes(from), `${file} has ${from}`);
    return { [file]: text.replace(from, to) };
  };
  for (const [path, files] of [
    ['/output', { 'output.html': null }],
    ['/panel.json', { 'scripts/panelBackendPlugin.mjs': null }],
    ['/api/events', { 'api/events.ts': null }],
    ['/api/data/patch', edit(data, 'patch: { fetch: patch }', 'patched: { fetch: patch }')],
    // The file compares another value with 'json', and a comment is no route.
    ['/api/data/json', edit(data, 'json: { fetch: jsonRead },', '// { json: { fetch: jsonRead } }')],
    // Still in the repository, but no longer in the site's build.
    ['/bridge', edit('vite.config.ts', "bridge: 'bridge.html'", "bridged: 'bridged.html'")],
    ['/panel.json', edit('vite.config.ts', 'panelBackendPlugin()', '// panelBackendPlugin()')],
    ['/version.json', edit('package.json', 'node scripts/prerender.mjs && node scripts/write-version.mjs && node scripts/write-bridge-files.mjs && node scripts/check-client-secrets.mjs dist"', 'node scripts/prerender.mjs"')],
  ]) {
    assert.ok(answers(tree, path), path);
    assert.match(pathProblems(changed(files), record, record).join('\n'), new RegExp(`no longer answer ${path}`), path);
  }
});

test('a path leaves the record only as a declared removal, which then needs its proof', () => {
  const gone = changed({ 'api/events.ts': null });
  assert.match(pathProblems(gone, without('/api/events'), record).join('\n'), /lacks \/api\/events, which main records/);
  const declared = { ...without('/api/events'), removed: [{ path: '/api/events', unusedSince: 'abc1234' }] };
  assert.deepEqual(newRemovals(declared, record), declared.removed);
  assert.deepEqual(newRemovals(declared, declared), [], 'a removal main already holds is not asked about again');
  assert.match(pathProblems(gone, record, declared).join('\n'), /no longer answer/);
});

test('a path a live page starts to use must be recorded', () => {
  assert.match(pathProblems(tree, without('/api/data/state'), without('/api/data/state')).join('\n'), /live pages use \/api\/data\/state/);
});
