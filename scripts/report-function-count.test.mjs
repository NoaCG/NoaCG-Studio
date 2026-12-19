// The fixture covers the routing cases that the current api/ tree may lack.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { routedFunctions } from './report-function-count.mjs';

test('discovers the committed API functions', () => {
  const functions = routedFunctions();
  assert.equal(functions.length > 0, true);
  assert.equal(
    functions.some((name) => name.startsWith('_lib/')),
    false,
    'api/_lib is not routed and must never be counted',
  );
});

test('counts what Vercel routes and skips what it does not', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'function-count-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (relative) => {
    mkdirSync(path.join(root, path.dirname(relative)), { recursive: true });
    writeFileSync(path.join(root, relative), '');
  };

  write('events.ts'); // a plain endpoint
  write('render/start.ts'); // nested, still one function
  write('admin/[...path].ts'); // a catch-all is one function, not one per route
  write('legacy/handler.mjs'); // any runtime extension counts
  write('_lib/http.ts'); // an underscore directory is invisible to routing
  write('_lib/deep/nested/helper.ts'); // ...at any depth
  write('render/_helpers/util.ts'); // ...and not only at the top level
  write('_disabled.ts'); // an underscore FILE is out too
  write('types.d.ts'); // a declaration is not a function
  write('README.md'); // nor is anything without a runtime extension

  assert.deepEqual(routedFunctions(root), [
    'admin/[...path].ts',
    'events.ts',
    'legacy/handler.mjs',
    'render/start.ts',
  ]);
});

test('reports a deployment with more than 13 functions successfully', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'function-count-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const scripts = path.join(root, 'scripts');
  const api = path.join(root, 'api');
  mkdirSync(scripts);
  mkdirSync(api);
  for (const name of ['report-function-count.mjs', 'measured.mjs', 'measured-receipt.mjs']) {
    copyFileSync(new URL(name, import.meta.url), path.join(scripts, name));
  }
  for (let route = 1; route <= 14; route++) {
    writeFileSync(path.join(api, `route-${route}.ts`), '');
  }

  const report = execFileSync(process.execPath, [path.join(scripts, 'report-function-count.mjs')], {
    encoding: 'utf8',
    env: { ...process.env, GATE_MEASURED_FILE: '' },
    windowsHide: true,
  });
  assert.equal(report.trim(), 'api/ routes 14 serverless functions.');
});
