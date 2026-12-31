#!/usr/bin/env node
// What one edit costs as the stored library grows (docs/work-specs/per-document-library-storage).
//
//   node scripts/library-storage-bench.mjs [--shapes small,owner,...] [--samples 20] [--format text|records] [--out <file.json>]
//
// Bundles the app's own model and storage modules, loads them into a blank Chromium page and edits
// synthetic libraries through them. No server, no account and no user data. Each shape runs in a
// fresh browser context: seed the store, reload (so opening is measured on a stored library), then
// time the edits. Bytes are counted in a separate pass, so counting never slows a timed edit.
//
// `--format records` stores the library one value per record (src/model/recordStore.ts); without it,
// one text per list, as every library is until it is converted.
//
// It measures the model and the storage, not React, playout or the network: "on the page" adds the
// re-reads the production page makes on a change (every production, and the graphics library when it
// moved), and a run on the real page is `e2e/configured/measure` (`autopublish`). Rows marked
// "proposed" time the spec's own design on the same data, before it is built: records held parsed,
// copied without copying their text, compared, and only the changed part written.
// Sizes are millions of characters (a string holding one character outside Latin-1 takes two bytes each).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? fallback : process.argv[at + 1];
};
const KB = 1024;

// Names carry an en dash, as real text does: one character outside Latin-1 makes the browser hold and
// store the whole string it is in at two bytes a character. A shape the store refuses is reported.
// `code` and `image` are characters per graphic. A library record holds its template twice (the
// Reset baseline), so the owner's shape is 138 x 2 x (35 + 24) KB, about 16 MB.
const OWNER = { graphics: 138, shows: 13, pool: 12, cues: 40, code: 35 * KB, image: 24 * KB };
const SHAPES = {
  small: { ...OWNER, graphics: 5, shows: 1, pool: 5 },
  owner: OWNER,
  'owner-no-images': { ...OWNER, image: 0 },
  'library-5x': { ...OWNER, graphics: 690, shows: 65 },
  'library-10x': { ...OWNER, graphics: 1380, shows: 130 },
  'one-large': { ...OWNER, graphics: 0, shows: 1, pool: 60, image: 125 * KB },
  'one-large-no-images': { ...OWNER, graphics: 0, shows: 1, pool: 60, image: 0 },
  'many-cues': { ...OWNER, graphics: 0, shows: 1, cues: 2000 },
  'one-large-10x': { ...OWNER, graphics: 0, shows: 1, pool: 600, image: 125 * KB },
  team: { ...OWNER, graphics: 0, shows: 1, pool: 60, image: 125 * KB, team: true },
};

const dir = mkdtempSync(path.join(tmpdir(), 'library-storage-bench-'));
async function bundleModel() {
  const from = (file) => JSON.stringify(path.join(root, 'src/model', file).replaceAll('\\', '/'));
  const entry = path.join(dir, 'entry.ts');
  writeFileSync(entry, ['shows', 'library', 'durableStore', 'teamShows', 'rundownHistory'].map((m) => `export * as ${m} from ${from(`${m}.ts`)};`).join('\n'));
  const bundle = await rolldown({ input: entry, platform: 'browser', plugins: [rawSuffix], logLevel: 'silent', transform: { define: { 'import.meta.env': '{}' } } });
  const { output } = await bundle.generate({ format: 'iife', name: 'model', codeSplitting: false });
  await bundle.close();
  return output[0].code;
}

/** In the page: the proposed edit, on parsed records this function owns, written to its own database. */
async function proposed({ showList, docs, samples }) {
  const copy = (v) => {
    if (typeof v !== 'object' || v === null) return v;
    if (Array.isArray(v)) return v.map(copy);
    const out = {};
    for (const key in v) out[key] = copy(v[key]);
    return out;
  };
  const same = (a, b) => {
    if (a === b) return true;
    if (typeof a !== 'object' || typeof b !== 'object' || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => same(a[key], b[key]));
  };
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('bench', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('kv');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const quantile = (list, q) => Math.round([...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.ceil(q * list.length) - 1)] * 10) / 10;
  const time = async (edit) => {
    const sync = [], confirm = [];
    let wrote = 0;
    for (let n = -2; n < samples; n++) {
      const t0 = performance.now();
      const puts = edit(n);
      const tx = db.transaction('kv', 'readwrite');
      for (const [key, text] of puts) tx.objectStore('kv').put(text, key);
      const t1 = performance.now();
      await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
      const t2 = performance.now();
      if (n >= 0) { sync.push(t1 - t0); confirm.push(t2 - t0); wrote = puts.reduce((sum, [, text]) => sum + text.length, 0); }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return { syncP50: quantile(sync, 0.5), syncP95: quantile(sync, 0.95), confirmP50: quantile(confirm, 0.5), confirmP95: quantile(confirm, 0.95), parsedM: 0, stringifiedM: Math.round(wrote / 1e4) / 100, putM: Math.round(wrote / 1e4) / 100 };
  };
  /** The production without its designs, plus each design that differs. */
  const parts = (before, after) => [
    [after.id, JSON.stringify({ ...after, graphics: after.graphics.map((g) => g.id) })],
    ...after.graphics.filter((g, i) => !same(g, before.graphics[i])).map((g) => [`${after.id}/${g.id}`, JSON.stringify(g)]),
  ];
  const results = {};
  results['proposed: cue edit'] = await time((n) => {
    const next = copy(showList[0]);
    next.cues[1].label = `Edit ${n}`;
    const puts = parts(showList[0], next);
    showList[0] = next;
    return puts;
  });
  results['proposed: cue edit, every list copied and compared'] = await time((n) => {
    const list = copy(showList);
    list[0].cues[1].label = `List ${n}`;
    const puts = list.flatMap((show, i) => (same(show, showList[i]) ? [] : parts(showList[i], show)));
    showList = list;
    copy(showList); copy(docs); // the page's own re-reads
    return puts;
  });
  if (docs.length) results['proposed: graphic rename'] = await time((n) => {
    docs[1] = { ...copy(docs[1]), name: `Renamed ${n}` };
    return [[docs[1].id, JSON.stringify(docs[1])]];
  });
  db.close();
  return results;
}

/** In the page: build the shape and store it. */
async function seed({ shape, samples, format }) {
  const { shows, library, durableStore } = window.model;
  await durableStore.hydrateDurableStore();
  if (!durableStore.isDurableStoreActive()) throw new Error('IndexedDB is not in use, so this would measure the fallback');
  if (format === 'records') {
    // Converted empty: a large shape cannot be stored as text at all.
    library.upsertGraphics([]);
    shows.upsertShows([]);
    await durableStore.commitDurableWrites();
    if (await durableStore.moveLibrary('records') !== 'done') throw new Error('The library was not converted');
  }
  let state = 0x2468ace;
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const noise = (length) => {
    const bytes = new Uint8Array(length);
    for (let i = 0; i < length; i++) bytes[i] = chars.charCodeAt((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) >>> 26);
    return new TextDecoder().decode(bytes);
  };
  const line = '  .line { color: "var(--accent)"; }\n';
  const template = (name) => ({
    name, type: 'lower-third', resolution: { width: 1920, height: 1080 }, fps: 50, html: '<div id="f0"></div>\n',
    css: line.repeat(Math.ceil(shape.code / line.length)), js: '', fields: [{ field: 'f0', ftype: 'textfield', title: 'Name', value: '' }],
    settings: {}, layers: [], assets: shape.image ? [{ path: 'assets/a.png', data: `data:image/png;base64,${noise(shape.image)}` }] : [],
  });
  const at = '2026-01-01T00:00:00.000Z';
  const docs = Array.from({ length: shape.graphics }, (_, i) => {
    const t = template(`Graphic – ${i}`);
    return { id: `g-${i}`, version: 1, name: t.name, type: t.type, packageId: null, template: t, baseline: t, entries: [], activeEntryId: null, createdAt: at, updatedAt: at };
  });
  const list = Array.from({ length: shape.shows }, (_, s) => ({
    id: `s-${s}`, version: 2, name: `Show – ${s}`, updatedAt: at, ...(shape.team ? { teamId: 't' } : {}),
    graphics: Array.from({ length: shape.pool }, (_, i) => ({ id: `s-${s}-g-${i}`, name: `Pool ${i}`, type: 'lower-third', savedAt: at, designAt: at, template: template(`Pool ${i}`) })),
    cues: Array.from({ length: shape.cues }, (_, i) => ({ id: `c-${i}`, sourceId: `s-${s}-g-${i % shape.pool}`, label: `Cue ${i}`, values: { f0: `Value ${i}` } })),
  }));
  for (const error of [docs.length ? library.upsertGraphics(docs) : null, shape.team ? null : shows.upsertShows(list)]) if (error) throw new Error(error);
  const refused = await durableStore.commitDurableWrites();
  if (refused) {
    // A page never shares text between records it read, so neither does this.
    const own = (records) => records.map((record) => JSON.parse(JSON.stringify(record)));
    return { refused, edits: await window.proposed({ showList: own(list), docs: own(docs), samples }) };
  }
  return { graphicsM: JSON.stringify(docs).length / 1e6, showsM: JSON.stringify(list).length / 1e6, team: shape.team ? JSON.stringify(list) : null };
}

/** In the reloaded page: open the store, then time each edit. */
async function measure({ shape, samples, team }) {
  const { shows, library, durableStore, teamShows, rundownHistory } = window.model;
  const started = performance.now();
  await durableStore.hydrateDurableStore();
  const hydrateMs = performance.now() - started;
  if (!durableStore.isDurableStoreActive()) throw new Error('The store timed out and fell back');
  if (team) teamShows.applyServerTeamShows(JSON.parse(team));
  const quantile = (list, q) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.ceil(q * list.length) - 1)];
  const round = (n) => Math.round(n * 10) / 10;
  const pause = () => new Promise((resolve) => setTimeout(resolve, 30));

  const cueId = 'c-1';
  // The production page reads its productions again on every change, and the library when it moved.
  let libraryRead = library.libraryStoreText();
  const page = () => { shows.loadShows(); if (library.libraryStoreText() !== libraryRead) { library.loadGraphics(); libraryRead = library.libraryStoreText(); } };
  const typed = (n) => {
    // The model steps of a typed save (useRundownHistory `perform`): read, copy, write, copy.
    const before = shows.loadEditableShow('s-0', shape.team ? 't' : undefined);
    rundownHistory.rundownSlice(before);
    const cue = before.cues.find((c) => c.id === cueId);
    const r = shows.updateShowCueChecked('s-0', cueId, { label: `Typed ${n}`, note: null, values: cue.values }, rundownHistory.cueTextKey(before, cueId));
    if (r.error) throw new Error(r.error);
    rundownHistory.rundownSlice(r.edited);
  };
  const edits = {
    'cue edit': { run: (n) => shows.updateShowCue('s-0', cueId, { label: `Edit ${n}` }) },
    'cue edit on the page': { run: (n) => shows.updateShowCue('s-0', cueId, { label: `Page ${n}` }), page: true },
    'typed cue save': { run: typed },
    ...(shape.graphics ? { 'graphic rename': { run: (n) => { const r = library.updateGraphic('g-1', { name: `Renamed ${n}` }); if (r.error) throw new Error(r.error); } } } : {}),
  };
  const results = {};
  for (const [name, { run, page: onPage }] of Object.entries(edits)) {
    if (onPage) window.addEventListener('spx-data-changed', page);
    const sync = [], confirm = [];
    for (let n = -2; n < samples; n++) { // two warm-up edits
      const t0 = performance.now();
      run(n);
      const t1 = performance.now();
      const refused = await durableStore.commitDurableWrites();
      const t2 = performance.now();
      if (refused) throw new Error(refused);
      if (n >= 0) { sync.push(t1 - t0); confirm.push(t2 - t0); }
      await pause();
    }
    const { parse, stringify } = JSON, { put } = IDBObjectStore.prototype;
    const moved = { parsed: 0, written: 0, put: 0 };
    JSON.parse = (text, ...rest) => { moved.parsed += String(text).length; return parse(text, ...rest); };
    JSON.stringify = (...args) => { const text = stringify(...args); moved.written += text?.length ?? 0; return text; };
    IDBObjectStore.prototype.put = function (value, key) { moved.put += value?.length ?? 0; return put.call(this, value, key); };
    try { run('counted'); await durableStore.commitDurableWrites(); } finally { Object.assign(JSON, { parse, stringify }); IDBObjectStore.prototype.put = put; }
    if (onPage) window.removeEventListener('spx-data-changed', page);
    results[name] = {
      syncP50: round(quantile(sync, 0.5)), syncP95: round(quantile(sync, 0.95)), confirmP50: round(quantile(confirm, 0.5)), confirmP95: round(quantile(confirm, 0.95)),
      parsedM: round(moved.parsed / 1e6), stringifiedM: round(moved.written / 1e6), putM: round(moved.put / 1e6),
    };
  }
  // What the start of every sync pass reads and copies here (backend/sync.ts `runSync`).
  const passed = performance.now();
  for (const record of [...shows.loadAllShows(), ...library.loadAllGraphics()]) JSON.stringify(record);
  const syncPassReadMs = round(performance.now() - passed);
  Object.assign(results, await window.proposed({ showList: shows.loadShows(), docs: library.loadAllGraphics(), samples }));
  return { hydrateMs: round(hydrateMs), syncPassReadMs, edits: results };
}

const wanted = arg('shapes', Object.keys(SHAPES).join(',')).split(',');
const unknown = wanted.filter((name) => !SHAPES[name]);
if (unknown.length) throw new Error(`Unknown shape ${unknown.join(', ')}. Shapes: ${Object.keys(SHAPES).join(', ')}`);
const samples = Number(arg('samples', 20));
const format = arg('format', 'text');
if (!['text', 'records'].includes(format)) throw new Error(`Unknown format ${format}`);
const report = { machine: { cpu: cpus()[0]?.model, cpus: cpus().length }, samples, format, shapes: {} };
let browser;
try {
  const code = await bundleModel();
  browser = await chromium.launch();
  report.machine.chromium = browser.version();
  for (const name of wanted) {
    const shape = SHAPES[name];
    const context = await browser.newContext();
    const page = await context.newPage();
    // A localhost address, answered here: IndexedDB needs an origin, and nothing is served.
    await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>bench</title>' }));
    const open = async () => { await page.goto('http://localhost/'); await page.addScriptTag({ content: `${code}\nwindow.model = model;\nwindow.proposed = ${proposed};` }); };
    await open();
    const { team, refused, edits, ...size } = await page.evaluate(seed, { shape, samples, format });
    if (refused) {
      report.shapes[name] = { refused, edits };
      console.log(`\n${name}: not saved. The app says: ${refused}`);
      console.table(edits);
      await context.close();
      continue;
    }
    await open();
    const cdp = await context.newCDPSession(page);
    const result = await page.evaluate(measure, { shape, samples, team });
    await cdp.send('HeapProfiler.collectGarbage');
    const { usedSize } = await cdp.send('Runtime.getHeapUsage');
    report.shapes[name] = { graphicsM: Math.round(size.graphicsM * 10) / 10, showsM: Math.round(size.showsM * 10) / 10, heldMB: Math.round(usedSize / 1e6), ...result };
    console.log(`\n${name}: graphics ${report.shapes[name].graphicsM}M, productions ${report.shapes[name].showsM}M characters; open ${result.hydrateMs} ms; sync pass read ${result.syncPassReadMs} ms; held ${report.shapes[name].heldMB} MB`);
    console.table(result.edits);
    await context.close();
  }
} finally {
  await browser?.close();
  rmSync(dir, { recursive: true, force: true });
}
const out = arg('out');
if (out) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
