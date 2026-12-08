// THE OGRAF INTEROP MATRIX THROUGH SUPERFLY.TV'S OGRAF DEVTOOL (#3220).
//
// e2e/fixtures/ograf-library/interop/matrix.json lists two kinds of package: ones written here in
// the shapes other OGraf tools produce (`packages`) and NoaCG's own exports, one per shape the
// OGraf export writes (`exports`). This puts every one of them through the checks of a tool
// nobody here wrote, ograf-devtool, and compares what it says with the `devtool` cell the matrix
// records for that package. A difference fails the run, so a known complaint is a named result
// and a new one is news.
//
// WHAT RUNS IS THE DEVTOOL'S OWN CODE, not a copy of its rules: its client modules are bundled
// from a checkout at the commit the matrix pins (`tools.ograf-devtool`), with only the browser
// app's plumbing stood in for (its local-folder file handler, which needs a person to pick a
// folder). The page asks it, per package, exactly what its Issues panel asks: the manifest
// against the EBU schema plus its own rules (`collectGraphicIssues` with `setupSchemaValidator`),
// the loaded module's interface (`validateGraphicModule`), and its automated Graphic test
// (`testGraphicModule`: load, update, skipAnimation, steps, stop, non-real-time seeks, dispose,
// concurrent calls). The schema files it fetches from ograf.ebu.io are answered with the
// vendored ones (interop/ebu-schema), so the run needs no network but the checkout.
//
// THE DEVTOOL IS NOT VENDORED (MIT, but a whole React app and its dependencies). Fetch it first:
//
//   git clone https://github.com/SuperFlyTV/ograf-devtool <dir>
//   git -C <dir> checkout <tools.ograf-devtool.commit from matrix.json>
//   (cd <dir>/client && npm ci --ignore-scripts)
//
// Usage (browser work - enqueue it):
//
//   npm run queue -- "node scripts/ograf-devtool-check.mjs --devtool <dir>"
//   node scripts/ograf-devtool-check.mjs --devtool <dir> [--record]
//
// `--record` writes what the devtool said into the matrix instead of comparing. Exit 1 on a
// difference, 2 on a checkout that is not the pinned commit.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, relative, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { rolldown } from 'rolldown';
import { exportFiles } from '../e2e/_ografBuild.ts';
import { appOrigin, flag, has, root, say, startDevServer, stopChild, stopChildren } from './ograf-walk-common.mjs';

const INTEROP = join(root, 'e2e/fixtures/ograf-library/interop');
const MATRIX_PATH = join(INTEROP, 'matrix.json');
const matrix = JSON.parse(readFileSync(MATRIX_PATH, 'utf8'));
const pin = matrix.tools['ograf-devtool'];
const devtool = resolve(flag('--devtool') ?? '');
const record = has('--record');

const head = (() => {
  try {
    return execFileSync('git', ['-C', devtool, 'rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim();
  } catch {
    return '';
  }
})();
if (head !== pin.commit) {
  console.error(`--devtool must be a checkout of ${pin.repo} at ${pin.commit} (got "${head || 'no checkout'}" at ${devtool}).`);
  process.exit(2);
}

// ── the devtool's modules, bundled for one page ─────────────────────────────

const CLIENT = join(devtool, 'client/src');
const ENTRY = join(CLIENT, '__noacg_check_entry.js');
const STUB_FILE_HANDLER = join(CLIENT, '__noacg_file_handler.js');
let stubbed = false;
const virtual = {
  name: 'noacg-devtool-entry',
  resolveId(source, importer) {
    if (source === ENTRY) return ENTRY;
    // The app's local-folder access needs a person to pick a folder; every file here is served.
    if (importer && /(^|\/)FileHandler(\.js)?$/.test(source)) {
      stubbed = true;
      return STUB_FILE_HANDLER;
    }
    return null;
  },
  load(id) {
    if (id === ENTRY) {
      return `export { setupSchemaValidator, validateGraphicModule, testGraphicModule } from './lib/graphic/verify.js';
export { collectGraphicIssues } from './lib/graphic/allIssues.js';
export { ResourceProvider } from './renderer/ResourceProvider.js';`;
    }
    if (id === STUB_FILE_HANDLER) return 'export const fileHandler = undefined;';
    return null;
  },
};

async function bundleDevtool() {
  const bundle = await rolldown({
    input: ENTRY,
    platform: 'browser',
    plugins: [virtual],
    transform: { define: { 'process.env.NODE_ENV': '"production"' } },
    logLevel: 'silent',
  });
  const { output } = await bundle.generate({ format: 'iife', name: 'OGRAF_DEVTOOL', codeSplitting: false });
  await bundle.close();
  // Nothing else stands in for the app's folder access; a checkout that imports it otherwise is not
  // the one this script was written against.
  if (!stubbed) throw new Error('the devtool no longer imports FileHandler.js as this script expects');
  return output[0].code;
}

// ── the packages ─────────────────────────────────────────────────────────────

function folderFiles(dir) {
  const files = new Map();
  const walk = (d) => {
    for (const e of readdirSync(d)) {
      const full = join(d, e);
      if (statSync(full).isDirectory()) walk(full);
      else files.set(relative(dir, full).split('\\').join('/'), readFileSync(full));
    }
  };
  walk(dir);
  return files;
}

async function packages() {
  const all = matrix.packages.map((p) => ({ name: p.name, files: folderFiles(join(INTEROP, p.name, 'package')) }));
  const server = await startDevServer();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(`${appOrigin}/app`);
    for (const e of matrix.exports) all.push({ name: e.name, files: await exportFiles(page, e.build) });
  } finally {
    await browser.close();
    stopChild(server);
  }
  return all;
}

/**
 * The matrix in its own layout (2-space indent, short lists of values on one line), so a recorded
 * run changes the cells it records and nothing else.
 */
function matrixJson(value, indent = '', lead = 0) {
  const next = indent + '  ';
  if (Array.isArray(value)) {
    if (!value.length) return '[]';
    const flat = (v) => v === null || typeof v !== 'object' || (Array.isArray(v) && v.every(flat));
    const inline = `[${value.map((v) => (Array.isArray(v) ? matrixJson(v) : JSON.stringify(v))).join(', ')}]`;
    const primitives = value.every((v) => v === null || typeof v !== 'object');
    if ((primitives || (value.length === 1 && value.every(flat))) && lead + inline.length <= 80) return inline;
    return `[\n${value.map((v) => next + matrixJson(v, next, next.length)).join(',\n')}\n${indent}]`;
  }
  if (value && typeof value === 'object') {
    const keys = Object.keys(value);
    if (!keys.length) return '{}';
    return `{\n${keys.map((k) => { const head = `${next}${JSON.stringify(k)}: `; return head + matrixJson(value[k], next, head.length); }).join(',\n')}\n${indent}}`;
  }
  return JSON.stringify(value);
}

// ── the run ──────────────────────────────────────────────────────────────────

const MIME = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };

/** In the page: the devtool's own checks for one package, as its Issues panel runs them. */
const CHECK_IN_PAGE = async ({ name, manifestFile, manifest }) => {
  const { setupSchemaValidator, collectGraphicIssues, validateGraphicModule, testGraphicModule, ResourceProvider } = window.OGRAF_DEVTOOL;
  const graphic = { path: `${name}/${manifestFile}`, folderPath: name, manifest };
  const line = (i) => `${i.severity}${i.id ? ` ${i.id}` : ''}: ${i.message}`;
  const issues = (await collectGraphicIssues(graphic, await setupSchemaValidator())).map(line);
  try {
    const element = document.createElement(await ResourceProvider.loadGraphic(ResourceProvider.graphicPath(name, manifest.main)));
    issues.push(...validateGraphicModule(element, manifest).map(line));
  } catch (e) {
    issues.push(`error: Error loading graphic: ${e.message || e}`);
  }
  const test = await new Promise((done) => {
    const timer = setTimeout(() => done({ status: 'did not finish in 60 s', log: '' }), 60_000);
    testGraphicModule(graphic, manifest, (log, status) => {
      if (/Everything looks ok!|Uh-oh! Something went wrong/.test(log.split('\n').pop())) {
        clearTimeout(timer);
        done({ status: status === true ? 'passed' : 'failed', log });
      }
    });
  });
  return { issues, test };
};

/**
 * The lines of a test log that say something is wrong, each after the step of the test it came in:
 * what the matrix records beside the status.
 */
function complaints(log) {
  const out = [];
  let step = '';
  for (const raw of log.split('\n')) {
    const line = raw.trim();
    if (/^(Call|Calling|Testing|Unloading|Mounting|--- )/.test(line)) step = line;
    else if (/^(⚠️|❌|ℹ️)|Bad return payload|Error thrown|Timeout/.test(line)) out.push(`${step}: ${line}`);
  }
  return out;
}

async function run() {
  const bundle = await bundleDevtool();
  const all = await packages();
  const byName = new Map(all.map((p) => [p.name, p.files]));
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path === '/bundle.js') {
      res.writeHead(200, { 'content-type': 'text/javascript' });
      return res.end(bundle);
    }
    const m = path.match(/^\/(?:LOCAL|REMOTE)\/([^/]+)\/(.+)$/);
    const body = m && byName.get(m[1])?.get(m[2]);
    if (m) {
      res.writeHead(body ? 200 : 404, { 'content-type': MIME[extname(m[2])] ?? 'application/octet-stream' });
      return res.end(req.method === 'HEAD' ? undefined : body ?? 'not found');
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><meta charset="utf-8"><title>ograf-devtool check</title><script src="/bundle.js"></script>');
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const browser = await chromium.launch();
  const results = {};
  try {
    const page = await browser.newPage();
    // The devtool fetches the schema from ograf.ebu.io; answer with the pinned, vendored files.
    await page.route('https://ograf.ebu.io/v1/specification/json-schemas/**', (route) => {
      const file = new URL(route.request().url()).pathname.replace('/v1/specification/json-schemas/', '');
      if (!matrix.schema.files[file]) return route.fulfill({ status: 404, body: 'not vendored' });
      return route.fulfill({ status: 200, contentType: 'application/json', body: readFileSync(join(INTEROP, 'ebu-schema', file)) });
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    for (const { name, files } of all) {
      const manifestFile = [...files.keys()].find((f) => f.endsWith('.ograf.json'));
      const manifest = JSON.parse(files.get(manifestFile).toString('utf8'));
      const { issues, test } = await page.evaluate(CHECK_IN_PAGE, { name, manifestFile, manifest });
      // A test that never ends is no result to record or compare: the run stops on it.
      if (test.status !== 'passed' && test.status !== 'failed') throw new Error(`${name}: the devtool's test ${test.status}`);
      results[name] = { issues, test: test.status, said: complaints(test.log) };
      say(`${name}: ${issues.length} issue(s), test ${test.status}`);
    }
  } finally {
    await browser.close();
    server.close();
  }
  return results;
}

try {
  const results = await run();
  const rows = [...matrix.packages, ...matrix.exports];
  if (record) {
    for (const row of rows) row.devtool = results[row.name];
    writeFileSync(MATRIX_PATH, `${matrixJson(matrix)}\n`);
    say(`recorded ${rows.length} devtool cells in ${relative(root, MATRIX_PATH)}`);
  } else {
    let differ = 0;
    for (const row of rows) {
      const want = JSON.stringify(row.devtool);
      const got = JSON.stringify(results[row.name]);
      if (want !== got) {
        differ++;
        say(`DIFFERS ${row.name}\n  matrix:  ${want}\n  devtool: ${got}`);
      }
    }
    say(differ ? `${differ} package(s) differ from the matrix` : `all ${rows.length} packages say what the matrix records`);
    process.exitCode = differ ? 1 : 0;
  }
} finally {
  stopChildren();
}
