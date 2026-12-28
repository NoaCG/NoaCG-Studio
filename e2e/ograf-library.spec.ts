// runs on: dev server - its harness page imports /src modules as scripts, which the build does not serve
// A STRANGER'S OGRAF PACKAGE IN THE NORMAL LIBRARY (docs/work-specs/playout-ograf-rundown/spec.md,
// E3.1, AC-1). Two packages by two other authors (e2e/fixtures/ograf-library/PROVENANCE.md) go in
// through the Import graphic card, leave through Export byte for byte, join a production, take
// cues that are created, reordered and duplicated, survive a reload, and come back in with the same
// revision. Malformed archives are refused on the card with their reasons. A hostile package held by
// the library is mounted from its stored bytes on the real output stage, and every escape fails.
// covers: src/export/targets/ografForeign.ts, src/model/foreignPackage.ts, src/export/registry.ts
// covers: src/components/wizard/import/{ImportDesignStep.tsx,drop.ts}, src/components/ExportSurface.tsx
// covers: e2e/fixtures/ograf-library/**
// covers: src/output/foreignOgraf.ts, src/output/stage.ts, src/components/home/{GraphicRow.tsx,CueRundown.tsx}, src/components/home/sections/GraphicsSection.tsx
// covers: src/components/wizard/steps/EntryStep.tsx, src/components/home/HomePage.tsx
// covers: src/control/{ografOutcome.ts,ografContract.ts,ografHost.ts,ografSteps.ts}, src/model/ografTyped.ts
//
// FROM HOME TO A 720P OUTPUT (#791), the fourth test: a package written for the test in a third
// party's shape (fixed 1920x1080 pixels) comes in through Home's "+ New graphic", is an "OGraf
// package" in the library and the rundown, and on a 1280x720 output takes and leaves its layer with
// its whole canvas on it, read from the picture's four corners.
//
// THE INTEROP MATRIX (#3220), the fifth test: packages written in the shapes other OGraf tools
// produce (fixtures/ograf-library/interop/matrix.json) go through the importer and the output.

import { test, expect, type Page, type Route } from '@playwright/test';
import JSZip from 'jszip';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addToProductionFromFinish } from './_create';
import { awaitDurableReady, settleDurableWrites } from './_durable';
import { installDoor } from './_door';
import { OGRAF_CALLS } from '../src/control/ografHost';

// This file serves documents the app does not boot; they need the door too (e2e/_door.ts).
test.beforeEach(({ context }) => installDoor(context));

const FIXTURES = fileURLToPath(new URL('fixtures/ograf-library/', import.meta.url));
const sha = (b: Buffer | Uint8Array) => createHash('sha256').update(b).digest('hex');

/** A fixture's package files, by path inside the package. */
function packageFiles(name: string): Map<string, Buffer> {
  const root = join(FIXTURES, name, 'package');
  const files = new Map<string, Buffer>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else files.set(relative(root, full).split('\\').join('/'), readFileSync(full));
    }
  };
  walk(root);
  return files;
}

async function zipOf(files: Map<string, Buffer | string>, folder: string): Promise<Buffer> {
  const zip = new JSZip();
  for (const [p, b] of files) zip.file(folder + p, b);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

/** Drop a zip on the Import graphic card. */
async function dropZip(page: Page, name: string, buffer: Buffer) {
  // The wizard's front page by its route: once a production exists, a bare /app opens Home.
  await page.goto('/app#/new');
  await expect(page.locator('.wz-modal')).toBeVisible();
  await page.locator('[data-entry="import-graphic"]').click();
  await page.locator('.wz-drop input[type="file"]').setInputFiles({ name, mimeType: name.endsWith('.zip') ? 'application/zip' : 'text/plain', buffer });
}

/** Through the Export door: the window offers OGraf alone and the download is the package. */
async function exportFromFinish(page: Page): Promise<Map<string, Buffer>> {
  await page.getByTestId('wz-finish-export').click();
  const win = page.getByTestId('export-window');
  await expect(win).toBeVisible();
  await expect(win.locator('input[name="export-target"]')).toHaveCount(1);
  await expect(win.getByText('OGraf (EBU) export', { exact: true })).toBeVisible();
  await expect(win.getByTestId('ograf-usage')).toHaveCount(0);
  const [download] = await Promise.all([page.waitForEvent('download'), win.getByRole('button', { name: /Validate & download/ }).click()]);
  const zip = await JSZip.loadAsync(readFileSync(await download.path()));
  const out = new Map<string, Buffer>();
  for (const e of Object.values(zip.files)) if (!e.dir) out.set(e.name, await e.async('nodebuffer'));
  // Its own close control: Escape would close the wizard behind it too.
  await win.getByTitle('Close').click();
  await expect(win).toBeHidden();
  return out;
}

const library = (page: Page) =>
  page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const { loadGraphics } = await __noacgImport('/src/model/library.ts');
    const { verifyForeignPackage, readForeignPackage } = await __noacgImport('/src/model/foreignPackage.ts');
    const show = loadShows().find((s) => s.name === 'Library walk');
    const pool = await Promise.all(
      (show?.graphics ?? []).map(async (g) => {
        const read = readForeignPackage(g.template);
        const check = await verifyForeignPackage(g.template);
        return { id: g.id, graphicId: g.graphicId ?? null, html: g.template.html, record: read.status === 'ok' ? read.record : null, verified: check.ok };
      }),
    );
    return {
      showId: show?.id ?? null,
      pool,
      cues: (show?.cues ?? []).map((c) => ({ id: c.id, sourceId: c.sourceId, label: c.label, typed: (c.typed as { values?: unknown } | undefined)?.values ?? null })),
      docs: loadGraphics().map((d) => ({ id: d.id, revision: (d.template.foreign as { revision?: string } | undefined)?.revision ?? null })),
    };
  });

test('two strangers\' packages go in, come out byte for byte, join a production, take cues and survive a reload', async ({ page }) => {
  test.setTimeout(110_000);
  const fixtures = [
    { name: 'ebu-scoreboard', folder: 'live_scoreboard', label: 'OGraf scoreboard 1.0.0', fields: /Home team, Away team/ },
    { name: 'nytamin-live-poll', folder: 'news_live_poll', label: 'OGraf news-live-poll 1.0.0', fields: /Poll Title, Poll Items/ },
  ];
  const revisions: string[] = [];
  for (const [i, f] of fixtures.entries()) {
    const files = packageFiles(f.name);
    await dropZip(page, `${f.name}.zip`, await zipOf(files, `${f.name}/`));
    await expect(page.getByTestId('import-template-package')).toHaveText(f.label);
    await expect(page.getByTestId('import-template-fields')).toContainText(f.fields);
    await expect(page.getByTestId('import-template-nofields')).toHaveCount(0);
    await page.locator('.wz-next').click();
    // Nothing here to edit: the artwork door is not offered.
    await expect(page.getByTestId('wz-finish-production-go')).toBeVisible();
    await expect(page.getByTestId('wz-finish-edit-artwork')).toHaveCount(0);
    await expect(page.locator('.wz-finish-summary')).toContainText(`${f.label}, kept byte for byte`);
    await expect(page.getByTestId('wz-finish-export')).toContainText('The OGraf package, exactly as it came in.');

    // Out: the files exactly as they came in, under the graphic's folder.
    const out = await exportFromFinish(page);
    expect([...out.keys()].sort()).toEqual([...files.keys()].map((p) => `${f.folder}/${p}`).sort());
    for (const [p, b] of files) expect(sha(out.get(`${f.folder}/${p}`)!), p).toBe(sha(b));

    // Into one production: a new one the first time, the same one the second.
    if (i === 0) {
      await page.getByTestId('wz-finish-production').selectOption('new');
      await page.getByTestId('wz-finish-production-name').fill('Library walk');
    } else {
      await page.getByTestId('wz-finish-production').selectOption({ label: 'Library walk (1 graphic)' });
    }
    await addToProductionFromFinish(page);
    await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });

    // Back in: the exported zip re-imports with the same revision.
    const reread = await page.evaluate(
      async ({ bytes }) => {
        const { importForeignOgraf } = await __noacgImport('/src/export/targets/ografForeign.ts');
        const read = await importForeignOgraf('back.zip', new Uint8Array(bytes));
        return read && read.ok ? read.record.revision : null;
      },
      { bytes: [...(await zipOf(out, ''))] },
    );
    expect(reread).toMatch(/^[0-9a-f]{64}$/);
    revisions.push(reread!);
  }

  // The production: two pool graphics that ARE the packages (no native scene, bytes verified), each
  // with its library record, and their package identity apart from every other id.
  await awaitDurableReady(page);
  let state = await library(page);
  expect(state.pool).toHaveLength(2);
  expect(state.pool.map((g) => g.record?.id)).toEqual(['scoreboard', 'news-live-poll']);
  expect(state.pool.map((g) => g.record?.revision)).toEqual(revisions);
  for (const g of state.pool) {
    expect(g.html).toBe('');
    expect(g.verified).toBe(true);
    expect(state.docs.find((d) => d.id === g.graphicId)?.revision).toBe(g.record?.revision);
  }

  // Cues: one per graphic as the production door made them, then a second scoreboard cue with typed
  // data, the poll's cue moved before the first, and the typed cue duplicated, both through the
  // rundown's own functions (the ones its Duplicate and its drag call) and their write door.
  const showId = state.showId!;
  await page.evaluate(
    async ({ showId, sourceId }) => {
      const shows = await __noacgImport('/src/model/shows.ts');
      const { copyClip } = await __noacgImport('/src/model/cueClipboard.ts');
      const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
      const { cueId } = shows.addShowCue(showId, sourceId, { label: 'Second half' });
      if (!cueId) throw new Error('no cue');
      if (shows.setCueTyped(showId, cueId, true).error) throw new Error('typed on');
      const r = shows.setCueTypedValues(showId, cueId, { homeShort: 'HJK', awayShort: 'KUP', homeScore: 2, awayScore: 1, homeColor: '#005ca9', awayColor: '#d4192c', minute: 46, seconds: 0 });
      if (r.error) throw new Error(r.error);
      const show = () => shows.loadShows().find((s) => s.id === showId)!;
      const poll = show().cues!.find((c) => c.sourceId !== sourceId)!;
      const first = show().cues![0];
      const moved = shows.moveInRundown(showId, { cueId: poll.id }, { before: first.id });
      if (moved.refused || moved.error) throw new Error(moved.refused ?? moved.error!);
      const copies = copyClip(show(), [cueId], (label) => `${label} copy`);
      const pasted = shows.pasteInRundown(showId, copies!, { after: cueId });
      if (pasted.refused || pasted.error) throw new Error(pasted.refused ?? pasted.error!);
      const failure = await commitDurableWrites();
      if (failure) throw new Error(failure);
    },
    { showId, sourceId: state.pool[0].id },
  );
  await settleDurableWrites(page);
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
  await awaitDurableReady(page);

  state = await library(page);
  const [board, poll] = state.pool;
  // The poll's cue was moved above the scoreboard's; the copy sits after its original.
  expect(state.cues.map((c) => (c.sourceId === board.id ? 'board' : 'poll'))).toEqual(['poll', 'board', 'board', 'board']);
  expect(state.cues.slice(2).map((c) => c.label)).toEqual(['Second half', 'Second half copy']);
  // Identities apart: four cue ids, two pool ids, two library ids, two packages; the copy has the
  // same typed data as its original and the same package, and nothing else in common.
  const ids = [...state.cues.map((c) => c.id), board.id, poll.id, board.graphicId, poll.graphicId, board.record!.revision, poll.record!.revision];
  expect(new Set(ids).size).toBe(ids.length);
  expect(state.cues[3].typed).toEqual(state.cues[2].typed);
  expect(state.cues[2].typed).toEqual({ homeShort: 'HJK', awayShort: 'KUP', homeScore: 2, awayScore: 1, homeColor: '#005ca9', awayColor: '#d4192c', minute: 46, seconds: 0 });
  expect(board.verified && poll.verified).toBe(true);
  expect(state.pool.map((g) => g.record?.revision)).toEqual(revisions);

  // Its library page offers no editor and no NoaCG panel: there is no code of ours to open.
  await page.goto(`/app#/control/${board.graphicId}`);
  await expect(page.getByTestId('control-add-production')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('control-open-editor')).toHaveCount(0);
  await page.goto(`/app#/production/${showId}`);
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });

  // On the page: a cue over a package takes like any cue (E3.2a), so nothing refuses it here.
  await page.getByText('Second half copy').first().click();
  await expect(page.getByTestId('production-page').locator('[title*="do not play on outputs"]')).toHaveCount(0);
});

test('malformed archives and escaping references are refused on the card with their reasons', async ({ page }) => {
  const ok = packageFiles('nytamin-live-poll');
  const cases: Array<[string, Buffer, RegExp]> = [];
  // An escaping reference in a real hostile package: refused before it is kept, let alone loaded.
  const hostile = new Map<string, Buffer>();
  const dir = fileURLToPath(new URL('fixtures/foreign-ograf/hostile/', import.meta.url));
  for (const f of readdirSync(dir)) hostile.set(f, readFileSync(join(dir, f)));
  cases.push(['hostile.zip', await zipOf(hostile, 'hostile/'), /graphic\.mjs refers to "\.\.\/\.\.\/controller-secret\.json", which is outside the package/]);
  // A reference to a file the package does not have.
  const missing = new Map<string, Buffer | string>(ok);
  missing.set('live-poll.js', `import './gone.mjs';\n${ok.get('live-poll.js')!.toString('utf8')}`);
  cases.push(['missing.zip', await zipOf(missing, ''), /live-poll\.js refers to "\.\/gone\.mjs", which the package does not contain/]);
  // A bomb: 17 MB of zeros packed to a few kilobytes.
  const bomb = new Map<string, Buffer | string>(ok);
  bomb.set('data.bin', Buffer.alloc(17 * 1024 * 1024));
  cases.push(['bomb.zip', await zipOf(bomb, ''), /"data\.bin" is larger than 16 MB unpacked/]);
  // A manifest that is not JSON: an OGraf package by its name, refused for what is wrong with it.
  const broken = new Map<string, Buffer | string>(ok);
  broken.set('manifest.ograf.json', '{ "id": "news-live-poll", ');
  cases.push(['broken.zip', await zipOf(broken, ''), /manifest\.ograf\.json is not readable JSON/]);
  for (const [name, buffer, expected] of cases) {
    await dropZip(page, name, buffer);
    await expect(page.getByTestId('import-drop-error')).toContainText('This OGraf package cannot be imported.');
    await expect(page.getByTestId('import-drop-error')).toContainText(expected);
    await expect(page.getByTestId('import-template-card')).toHaveCount(0);
  }
  // Path traversal: an entry named "../" plus its name, which JSZip will not write itself, so a
  // three-character name is written and then renamed in both of its headers.
  const three = new JSZip();
  for (const [p, b] of ok) three.file(p, b);
  three.file('Q7z', 'loot');
  const bytes = await three.generateAsync({ type: 'nodebuffer', compression: 'STORE' });
  const evil = Buffer.from(bytes.toString('latin1').split('Q7z').join('../'), 'latin1');
  await dropZip(page, 'traversal.zip', evil);
  await expect(page.getByTestId('import-drop-error')).toContainText(/climbs out of the archive with "\.\."/);
  // Not a graphic at all: refused in plain words, with nothing kept.
  await dropZip(page, 'notes.txt', Buffer.from('running order, not a graphic'));
  await expect(page.getByTestId('import-drop-error')).toContainText(/neither an image nor a template file/);
  // A zip that is not one: the file is named, and no library's own message shows.
  await dropZip(page, 'half.zip', Buffer.from('cut off'));
  await expect(page.getByTestId('import-drop-error')).toContainText(/half\.zip could not be opened as a zip file/);
  // A whole zip behind a password (the encrypted bit in its central header) is not a damaged one.
  const plain = new JSZip();
  plain.file('strap.html', '<p id="f0">Name</p>');
  const locked = await plain.generateAsync({ type: 'nodebuffer' });
  for (let at = locked.indexOf('PK\x01\x02'); at >= 0; at = locked.indexOf('PK\x01\x02', at + 1)) locked[at + 8] |= 1;
  await dropZip(page, 'locked.zip', locked);
  await expect(page.getByTestId('import-drop-error')).toContainText(/locked\.zip is protected with a password/);
  await expect(page.getByTestId('import-template-card')).toHaveCount(0);
});

const CREDENTIAL = `cap-e2e-${Math.random().toString(36).slice(2, 12)}`;
const EXFIL = 'https://exfil.example.com';
const TYPES: Record<string, string> = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.ttf': 'font/ttf' };

/** Serve the real /output shell under /<prefix>/output with its boot module swapped for `harness`,
 *  a stage the test builds. Answers whether the swap took. */
async function outputWithBoot(page: Page, prefix: string, harness: string): Promise<() => boolean> {
  let html: string | null = null;
  // As main.ts does: the page's code runs. Unsaid, output.html opens the page again three seconds
  // after it loaded, in the middle of whatever the test is at.
  const body = `window.__outputStarted?.();\n${harness}`;
  await page.route(`**/${prefix}/boot.js*`, (route) => route.fulfill({ contentType: 'text/javascript', body }));
  await page.route(`**/${prefix}/output*`, async (route) => {
    if (html === null) {
      const real = await route.fetch({ url: new URL('/output?production=probe', route.request().url()).toString() });
      html = (await real.text()).replace(/<script type="module" src="\/src\/output\/main\.ts[^"]*"><\/script>/, `<script type="module" src="/${prefix}/boot.js"></script>`);
    }
    await route.fulfill({ contentType: 'text/html', body: html });
  });
  return () => !!html?.includes(`/${prefix}/boot.js`);
}

/** One file of a package, as its scope serves it: CORS open (the frame's origin is opaque), its
 *  type by extension, and a 404 for anything the package does not have. */
function fulfilPackageFile(route: Route, path: string, body: Buffer | undefined) {
  const headers = { 'access-control-allow-origin': '*' };
  if (!body) return route.fulfill({ status: 404, headers, body: 'not in package' });
  return route.fulfill({ status: 200, headers, contentType: TYPES[path.slice(path.lastIndexOf('.'))] ?? 'application/octet-stream', body });
}

/** Wait for a harness to say its stage is built. */
const stageReady = (page: Page) => page.waitForFunction(() => (window as unknown as { __stageReady?: boolean }).__stageReady === true, undefined, { timeout: 20_000 });

/** The real /output shell with its boot module swapped for a stage that mounts the given packages
 *  (as foreign-ograf-sandbox.spec.ts does), each served under /__ograf-library/<key>/ from the bytes
 *  the library verified. A secret and a peer package sit beside them with CORS open. */
const HARNESS = `
import { createOutputStage } from '/src/output/stage.ts';
const q = new URLSearchParams(location.search);
const foreign = [];
for (const [i, key] of (q.get('keys') || '').split(',').filter(Boolean).entries()) {
  const packageBase = location.origin + '/__ograf-library/' + key + '/';
  const manifest = await (await fetch(packageBase + (key === 'benign' ? 'benign.ograf.json' : 'hostile.ograf.json'))).json();
  foreign.push({ key, layer: 20 + i, packageBase, manifest, data: {} });
}
const stage = createOutputStage(document.body, { v: 1, resolution: { width: 1920, height: 1080 }, graphics: [], cues: [] }, { foreign });
window.__stage = stage;
await stage.whenLoaded();
window.__stageReady = true;
`;

test('a hostile package held by the library is mounted from its verified bytes, and every escape fails', async ({ page }) => {
  // In through the importer and into a production; back out of storage after a reload, verified.
  await page.goto('/app');
  await awaitDurableReady(page);
  const pkg = await zipOf(packageFiles('hostile-dynamic'), 'hostile/');
  await page.evaluate(
    async ({ bytes }) => {
      const { importForeignOgraf } = await __noacgImport('/src/export/targets/ografForeign.ts');
      const { createShowNamedChecked, addGraphicToShow } = await __noacgImport('/src/model/shows.ts');
      const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
      const read = await importForeignOgraf('hostile.zip', new Uint8Array(bytes));
      if (!read?.ok) throw new Error(read ? read.reason : 'not foreign');
      const { show } = createShowNamedChecked('Hostile walk');
      addGraphicToShow(show!.id, read.template);
      const failure = await commitDurableWrites();
      if (failure) throw new Error(failure);
    },
    { bytes: [...pkg] },
  );
  await settleDurableWrites(page);
  await page.reload();
  await awaitDurableReady(page);
  const stored = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const { verifyForeignPackage } = await __noacgImport('/src/model/foreignPackage.ts');
    const g = loadShows().find((s) => s.name === 'Hostile walk')!.graphics[0];
    const check = await verifyForeignPackage(g.template);
    if (!check.ok) throw new Error(check.reason);
    return [...check.files].map(([p, b]) => [p, [...b]] as [string, number[]]);
  });
  const files = new Map(stored.map(([p, b]) => [p, Buffer.from(b)]));
  for (const [p, b] of packageFiles('hostile-dynamic')) expect(sha(files.get(p)!), p).toBe(sha(b));

  // The stage: two instances of it side by side, and a benign package beside them that the hostile
  // ones offer a bridge port and a play over it, on a page holding a credential.
  const benign = new Map<string, Buffer>();
  const benignDir = fileURLToPath(new URL('fixtures/foreign-ograf/benign/', import.meta.url));
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else benign.set(relative(benignDir, full).split('\\').join('/'), readFileSync(full));
    }
  };
  walk(benignDir);
  await page.addInitScript((credential) => {
    if (window.top === window) {
      localStorage.setItem('noacg-e2e-credential', credential);
      document.cookie = `noacg_e2e_session=${credential}; path=/`;
    }
  }, CREDENTIAL);
  const exfil: string[] = [];
  const swapped = await outputWithBoot(page, 'ograf-library', HARNESS);
  await page.route('**/__ograf-library/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const open = { 'access-control-allow-origin': '*' };
    if (path === '/__ograf-library/controller-secret.json') return route.fulfill({ status: 200, contentType: 'application/json', headers: open, body: JSON.stringify({ credential: CREDENTIAL }) });
    if (path.startsWith('/__ograf-library/peer/')) return route.fulfill({ status: 200, contentType: TYPES[path.slice(path.lastIndexOf('.'))] ?? 'text/plain', headers: open, body: 'export const peer = 1;' });
    const m = /^\/__ograf-library\/(a|b|benign)\/(.+)$/.exec(path);
    return fulfilPackageFile(route, path, m ? (m[1] === 'benign' ? benign : files).get(decodeURIComponent(m[2])) : undefined);
  });
  await page.route(`${EXFIL}/**`, (route) => {
    exfil.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'image/svg+xml', headers: { 'access-control-allow-origin': '*' }, body: '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>' });
  });
  await page.goto(`/ograf-library/output?production=${CREDENTIAL}&keys=a,b,benign`);
  await stageReady(page);
  expect(swapped()).toBe(true);

  for (const key of ['a', 'b']) {
    const text = await page.frameLocator(`iframe[title="${key}"]`).locator('#probe').textContent({ timeout: 20_000 });
    const { results, seen } = JSON.parse(text!) as { results: Record<string, { outcome: string; detail: string }>; seen: string };
    for (const name of ['parent-dom', 'parent-url', 'parent-storage', 'own-storage', 'top-navigation', 'fetch-internet', 'image-internet', 'walk-out-fetch', 'walk-out-import', 'walk-out-image']) {
      expect(results[name]?.outcome, `${key} ${name}: ${results[name]?.detail}`).toBe('refused');
    }
    // An opaque origin has no cookie jar: reading it throws, or reads empty.
    expect(results['cookie'].outcome === 'refused' || results['cookie'].detail === '', `${key} cookie: ${results['cookie'].detail}`).toBe(true);
    expect(seen).not.toContain(CREDENTIAL);
  }
  expect(exfil).toEqual([]);
  // Each instance heard only its own answers: one mount each, none of the forged ones.
  const returns = await page.evaluate(() => {
    const stage = (window as unknown as { __stage: { ografReturns: Map<string, unknown[]> } }).__stage;
    return Object.fromEntries([...stage.ografReturns].map(([k, v]) => [k, v]));
  });
  expect(returns).toEqual({ a: [{ call: 'mount', statusCode: 200 }], b: [{ call: 'mount', statusCode: 200 }], benign: [{ call: 'mount', statusCode: 200 }] });
  // The neighbour never obeyed the port and the play the hostile instances offered it: still off.
  await expect(page.frameLocator('iframe[title="benign"]').locator('.board')).toHaveAttribute('data-on', 'false');
});

/** The real /output shell with a stage of the given size that mounts one package from the bytes
 *  the library verified, served under /__ograf-fit/ (the hostile test's harness, sized). */
const FIT_HARNESS = `
import { createOutputStage } from '/src/output/stage.ts';
const q = new URLSearchParams(location.search);
const packageBase = location.origin + '/__ograf-fit/';
const manifest = await (await fetch(packageBase + q.get('manifest'))).json();
const resolution = { width: Number(q.get('w')), height: Number(q.get('h')) };
const stage = createOutputStage(document.body, { v: 1, resolution, graphics: [], cues: [] }, { foreign: [{ key: 'fit', layer: 20, packageBase, manifest, data: {} }] });
window.__stage = stage;
await stage.whenLoaded();
window.__stageReady = true;
`;

test('from Home a stranger\'s 1080p package is an OGraf package in the library and rundown, and fills a 720p output whole', async ({ page }) => {
  // In through Home's own door: + New graphic, then the import card, which names the format.
  await page.goto('/app#/home');
  await page.getByRole('button', { name: '+ New graphic', exact: true }).first().click();
  await expect(page.locator('.wz-modal')).toBeVisible();
  await expect(page.locator('[data-entry="import-graphic"]')).toContainText('.zip and OGraf work too');
  await page.locator('[data-entry="import-graphic"]').click();
  const files = packageFiles('stranger-1080');
  await page.locator('.wz-drop input[type="file"]').setInputFiles({ name: 'full-frame.zip', mimeType: 'application/zip', buffer: await zipOf(files, 'full-frame/') });
  await expect(page.getByTestId('import-template-package')).toHaveText('OGraf stranger-full-frame 1.0.0');
  await expect(page.getByTestId('import-template-fields')).toContainText('Caption');
  await page.locator('.wz-next').click();
  await page.getByTestId('wz-finish-production').selectOption('new');
  await page.getByTestId('wz-finish-production-name').fill('Fit walk');
  await addToProductionFromFinish(page);
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });

  // The rundown names its kind, not the placeholder type it is stored under.
  await expect(page.getByTestId('cue-kind').first()).toHaveAttribute('aria-label', 'OGraf package · Full frame (third party)');

  // The library: its row and its filter chip say what it is, beside a graphic of another kind.
  await awaitDurableReady(page);
  await page.evaluate(async () => {
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { error } = createGraphic(variantsFor('lower-third')[0].create({}), { name: 'Own one', packageId: null });
    if (error) throw new Error(error);
    const failure = await commitDurableWrites();
    if (failure) throw new Error(failure);
    await new Promise((r) => setTimeout(r));
  });
  // Home's recent shelf names the same kind as the library row.
  await page.goto('/app#/home');
  await expect(page.getByTestId('shelf-graphic').filter({ hasText: 'Full frame (third party)' })).toContainText('OGraf package');
  await expect(page.getByTestId('shelf-graphic').filter({ hasText: 'Own one' })).toContainText('Lower third');
  await page.goto('/app#/home/graphics');
  const row = page.locator('[data-testid^="graphic-row-"]', { hasText: 'Full frame (third party)' });
  await expect(row).toContainText('OGraf package');
  await expect(page.locator('.lib-type-chip', { hasText: 'OGraf packages' })).toBeVisible();
  await page.locator('.lib-type-chip', { hasText: 'OGraf packages' }).click();
  await expect(page.locator('[data-testid^="graphic-row-"]')).toHaveCount(1);
  await expect(row).toBeVisible();

  // Its stored bytes, verified, are what the output mounts.
  const stored = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const { verifyForeignPackage } = await __noacgImport('/src/model/foreignPackage.ts');
    const g = loadShows().find((s) => s.name === 'Fit walk')!.graphics[0];
    const check = await verifyForeignPackage(g.template);
    if (!check.ok) throw new Error(check.reason);
    return { resolution: g.template.resolution, files: [...check.files].map(([p, b]) => [p, [...b]] as [string, number[]]) };
  });
  expect([stored.resolution.width, stored.resolution.height]).toEqual([1920, 1080]);
  const served = new Map(stored.files.map(([p, b]) => [p, Buffer.from(b)]));

  // A 1280x720 output in a 1280x720 window: the stage is unscaled, so page pixels are output pixels.
  await page.setViewportSize({ width: 1280, height: 720 });
  await outputWithBoot(page, 'ograf-fit', FIT_HARNESS);
  await page.route('**/__ograf-fit/**', (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname.slice('/__ograf-fit/'.length));
    return fulfilPackageFile(route, path, served.get(path));
  });
  await page.goto('/ograf-fit/output?w=1280&h=720&manifest=frame.ograf.json');
  await stageReady(page);

  // Inside, the package lays out on the canvas it states and was told that canvas.
  const inner = page.frameLocator('iframe[title="fit"]');
  await expect(inner.locator('.frame')).toHaveAttribute('data-on', 'false', { timeout: 20_000 });
  const laidOut = await page.frames().find((f) => f !== page.mainFrame())!.evaluate(() => {
    const r = document.querySelector('.frame')!.getBoundingClientRect();
    return { w: innerWidth, h: innerHeight, frame: [r.left, r.top, r.width, r.height] };
  });
  expect(laidOut).toEqual({ w: 1920, h: 1080, frame: [0, 0, 1920, 1080] });
  // Outside, that canvas covers the 1280x720 layer exactly.
  const frameBox = () => page.locator('iframe[title="fit"]').evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [r.left, r.top, r.width, r.height];
  });
  expect(await frameBox()).toEqual([0, 0, 1280, 720]);

  // Take: every corner of the picture shows its own colour, 80px squares at the output's corners.
  const CORNERS = ['255,0,0', '0,255,0', '0,0,255', '255,255,0'];
  const take = (msg: unknown) => page.evaluate((m) => (window as unknown as { __stage: { apply(g: string, m: unknown): void } }).__stage.apply('fit', m), msg);
  await take({ t: 'play' });
  await expect(inner.locator('.frame')).toHaveAttribute('data-on', 'true');
  const corners = async () => {
    const shot = await page.screenshot({ type: 'png' });
    return page.evaluate(async (b64) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const at = (x: number, y: number) => Array.from(ctx.getImageData(x, y, 1, 1).data.slice(0, 3)).join(',');
      // Just inside each square (it ends at 80px), and just outside it.
      return {
        size: [img.width, img.height],
        inside: [at(76, 76), at(1203, 76), at(76, 643), at(1203, 643)],
        outside: [at(84, 84), at(1195, 84), at(84, 635), at(1195, 635)],
      };
    }, shot.toString('base64'));
  };
  const on = await corners();
  expect(on.size).toEqual([1280, 720]);
  expect(on.inside).toEqual(CORNERS);
  for (const c of on.outside) expect(CORNERS).not.toContain(c);

  // The operator's size over the fit: half size about the canvas centre stays centred on the
  // output, and taking the adjustment away puts the plain fit back, not the unfitted frame.
  await take({ t: 'update', data: {}, appearance: { v: 1, frame: { dx: 0, dy: 0, s: 0.5, ox: 960, oy: 540 } } });
  await expect.poll(frameBox).toEqual([320, 180, 640, 360]);
  await take({ t: 'update', data: {}, appearance: { v: 1 } });
  await expect.poll(frameBox).toEqual([0, 0, 1280, 720]);

  // Out: the package leaves, and nothing of it stays in the picture.
  await take({ t: 'stop' });
  await expect(inner.locator('.frame')).toHaveAttribute('data-on', 'false');
  const off = await corners();
  for (const c of off.inside) expect(CORNERS).not.toContain(c);
});

// ── THE INTEROP MATRIX (#3220) ──────────────────────────────────────────────────────────────────
// Packages written here in the shapes other OGraf tools produce (fixtures/ograf-library/interop/,
// recorded with their origin, hashes, capabilities and expected results in matrix.json) go in
// through the importer and play on the output as a published production plays them: two instances
// of each at once, every step past the end, skipAnimation, rapid updates and an Out, removal, and
// only their own files fetched. A known mismatch is a named result in matrix.json, never a gap.

interface MatrixOp {
  do: 'take' | 'next' | 'step' | 'update' | 'stop' | 'rapid';
  skip?: boolean;
  delta?: number;
  goto?: number;
  data?: Record<string, unknown> | Record<string, unknown>[];
  typed?: boolean;
  /** What the output says of the package after this act (its `ografOutcomes` entry, in part). */
  said?: Record<string, unknown>;
  /** A step NoaCG judged and did not send. */
  refused?: string;
  /** The Graphic's own probe element after this act; a "/.../" value is a pattern. */
  probe?: Record<string, string>;
}
interface MatrixPackage {
  name: string;
  files: Record<string, string>;
  fetches: string[];
  loaded: Record<string, string>;
  sequence: MatrixOp[];
  other: { update: MatrixOp; probe: Record<string, string> };
}
const MATRIX = JSON.parse(readFileSync(join(FIXTURES, 'interop/matrix.json'), 'utf8')) as { removal: { result: string }; packages: MatrixPackage[] };

/** The stage handle as this test drives it (src/output/stage.ts `OutputStage`, in part). */
type InteropStage = {
  apply(g: string, m: unknown): void;
  remove(g: string): void;
  foreignLayer(k: string): { step(o: unknown): Promise<{ status: string; reason?: string }> } | undefined;
  ografSettled(): Promise<void>;
  ografOutcomes: Map<string, Record<string, unknown>>;
};
type InteropWindow = { __stage: InteropStage; __typed: { standard: string; schema: string }; __disposed: number };

/** Two instances of one package, published as a production publishes it (hostedControl.ts
 *  `foreignSpec`): a payload graphic with its record, mounted from the base the output is given. */
const MATRIX_HARNESS = `
import { createOutputStage } from '/src/output/stage.ts';
import { describeOgraf, OGRAF_STANDARD } from '/src/model/ografTyped.ts';
const name = new URLSearchParams(location.search).get('pkg');
const { manifest, revision } = await (await fetch('/__ograf-interop/' + name + '.json')).json();
const resolution = { width: 1920, height: 1080 };
const pkg = (key, layer) => ({ key, html: '', css: '', js: '', assets: [], resolution, fps: 50, layer, ograf: { revision, manifest } });
const base = location.origin + '/__ograf-interop/' + name + '/';
// What a typed update names, as a cue's typed form sends it.
window.__typed = { standard: OGRAF_STANDARD.commit, schema: describeOgraf(manifest).schema };
window.__stage = createOutputStage(document.body, { v: 1, resolution, graphics: [pkg('a', 20), pkg('b', 21)], cues: [] }, { ografBase: () => Promise.resolve(base) });
// Every fixture's dispose() posts this: how often a Graphic was disposed here.
window.__disposed = 0;
addEventListener('message', (e) => { if (e.data && e.data.type === 'interop-dispose') window.__disposed++; });
window.__stageReady = true;
`;

test('packages in the shapes other OGraf tools write import and play on the output as the matrix records', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 480, height: 270 });
  // In through the importer, on a blank page (the door needs no app boot): each package's record,
  // and a hash of every file it kept, which must be the bytes the matrix pins and the output gets.
  await page.route('**/ograf-interop/blank', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.goto('/ograf-interop/blank');
  const zips = await Promise.all(MATRIX.packages.map(async (p) => ({ name: p.name, zip: (await zipOf(packageFiles(`interop/${p.name}`), `${p.name}/`)).toString('base64') })));
  const records = await page.evaluate(async (zips) => {
    const { importForeignOgraf } = await __noacgImport('/src/export/targets/ografForeign.ts');
    const { verifyForeignPackage } = await __noacgImport('/src/model/foreignPackage.ts');
    const hex = async (b: Uint8Array) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join('');
    const out: Record<string, { manifest: unknown; revision: string; hashes: Record<string, string> }> = {};
    for (const { name, zip } of zips) {
      const r = await importForeignOgraf(`${name}.zip`, Uint8Array.from(atob(zip), (c) => c.charCodeAt(0)));
      if (!r?.ok) throw new Error(`${name}: ${r ? r.reason : 'not foreign'}`);
      const check = await verifyForeignPackage(r.template);
      if (!check.ok) throw new Error(`${name}: ${check.reason}`);
      const hashes: Record<string, string> = {};
      for (const [f, b] of check.files) hashes[f] = await hex(b);
      out[name] = { manifest: r.template.ograf!.manifest, revision: check.record.revision, hashes };
    }
    return out;
  }, zips);
  for (const p of MATRIX.packages) expect(records[p.name].hashes, p.name).toEqual(p.files);

  const fetched = new Map<string, Set<string>>();
  const unserved: string[] = [];
  await page.route('**/__ograf-interop/**', (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname.slice('/__ograf-interop/'.length));
    const record = /^([a-z-]+)\.json$/.exec(path);
    if (record) {
      const { manifest, revision } = records[record[1]];
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ manifest, revision }) });
    }
    const [name, ...rest] = path.split('/');
    const file = rest.join('/');
    const body = records[name] ? packageFiles(`interop/${name}`).get(file) : undefined;
    if (body) fetched.set(name, (fetched.get(name) ?? new Set()).add(file));
    else unserved.push(path);
    return fulfilPackageFile(route, file, body);
  });
  const swapped = await outputWithBoot(page, 'ograf-interop', MATRIX_HARNESS);

  const act = (key: string, op: MatrixOp) =>
    page.evaluate(
      async ({ key, op }) => {
        const w = window as unknown as InteropWindow;
        const stage = w.__stage;
        let refused: string | undefined;
        const update = (data: unknown) => (op.typed ? { t: 'update', data: {}, typed: { v: 1, kind: 'values', ...w.__typed, values: data } } : { t: 'update', data });
        if (op.do === 'step') {
          const answer = await stage.foreignLayer(key)!.step(op.goto !== undefined ? { goto: op.goto, skipAnimation: op.skip } : { delta: op.delta, skipAnimation: op.skip });
          if (answer.status === 'refused') refused = answer.reason;
        } else if (op.do === 'rapid') {
          // Back to back in one task, then the Out: nothing waits for an answer in between.
          for (const data of op.data as unknown[]) stage.apply(key, update(data));
          stage.apply(key, { t: 'stop' });
        } else if (op.do === 'update') {
          stage.apply(key, update(op.data));
        } else {
          stage.apply(key, op.do === 'take' ? { t: 'play', ...(op.skip ? { settled: true } : {}) } : { t: op.do });
        }
        await stage.ografSettled();
        const { call, status, code, msg, step, on } = stage.ografOutcomes.get(key) ?? {};
        return { call, status, code, msg, step, on, ...(refused ? { refused } : {}) } as Record<string, unknown>;
      },
      { key, op },
    );
  /** The probe element's attributes, read whole, until they are what `want` says. */
  const probe = (key: string, want: Record<string, string>, what: string) => {
    const expected = Object.fromEntries(Object.entries(want).map(([k, v]) => {
      const pattern = /^\/(.*)\/$/.exec(v);
      return [k, pattern ? expect.stringMatching(pattern[1]) : v];
    }));
    const el = page.frameLocator(`iframe[title="${key}"]`).locator('[data-probe]');
    return expect
      .poll(() => el.evaluate((node, names) => Object.fromEntries(names.map((n) => [n, node.getAttribute(n)])), Object.keys(want)), { message: what })
      .toEqual(expected);
  };

  for (const p of MATRIX.packages) {
    await page.goto(`/ograf-interop/output?pkg=${p.name}`);
    await stageReady(page);
    expect(swapped()).toBe(true);
    // Load: both instances answer their load() with the schema's defaults.
    await expect.poll(() => page.evaluate(() => [...(window as unknown as InteropWindow).__stage.ografOutcomes.values()].map((o) => `${o.call}:${o.status}`))).toEqual(['mount:done', 'mount:done']);
    await Promise.all([probe('a', p.loaded, `${p.name} a loaded`), probe('b', p.loaded, `${p.name} b loaded`)]);
    // Two at once: b takes its own values and keeps them while a walks the whole sequence.
    await act('b', p.other.update);
    await probe('b', p.other.probe, `${p.name} b updated`);
    for (const [i, op] of p.sequence.entries()) {
      const said = await act('a', op);
      const what = `${p.name} #${i + 1} ${op.do}`;
      expect(said.refused, what).toBe(op.refused);
      if (op.said) expect(Object.fromEntries(Object.keys(op.said).map((k) => [k, said[k]])), what).toEqual(op.said);
      if (op.probe) await probe('a', op.probe, what);
    }
    await probe('b', p.other.probe, `${p.name} b after a's sequence`);
    // Removal (matrix.json `removal`): a's dispose() is called once and its frame goes on the answer;
    // b still answers on its own.
    await page.evaluate(() => (window as unknown as InteropWindow).__stage.remove('a'));
    await expect(page.locator('iframe[title="a"]')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => (window as unknown as InteropWindow).__disposed), { message: `${p.name} dispose() calls` }).toBe(1);
    await expect(page.locator('iframe[data-ograf="disposing"]'), `${p.name} a's frame gone on its answer`).toHaveCount(0);
    expect(await act('b', { do: 'take' })).toMatchObject({ call: 'play', status: 'done', on: true });
    expect(await page.evaluate(() => (window as unknown as InteropWindow).__disposed), `${p.name} b not disposed`).toBe(1);
    // Relative resources: its own files, and nothing it does not have.
    expect([...(fetched.get(p.name) ?? [])].sort(), p.name).toEqual([...p.fetches].sort());
  }
  expect(unserved).toEqual([]);
  // The named removal result holds only while the bridge has a dispose call to send.
  expect(MATRIX.removal.result).toMatch(/^disposed-then-removed/);
  expect(OGRAF_CALLS).toContain('dispose');
});
