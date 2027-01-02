// guards: src/model/productionHandover.ts, src/model/productionDelivery.ts, src/packs/graphicsPack.ts, src/model/cueShortcuts.ts, cli/src/handover.ts
// Folders and pins handed over with a rundown (docs/work-specs/show-control-surfaces/spec.md AC-6):
// the shape, the label and folder-name resolution with its refusals, where folders put their cues,
// the production a delivery builds with them, and the CLI's copy giving the same answers.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';
import './lib/tsResolve.mjs';

// Dynamic, after the resolver: these modules name their siblings by `.js`, as the server's emit needs.
const { gatheredOrder, handoverProblem, handoverRows, readHandover, resolveHandover } = await import('../src/model/productionHandover.ts');
const { foldSelection } = await import('../src/model/showFolders.ts');
const { addedToProduction, deliveredProduction } = await import('../src/model/productionDelivery.ts');
const cli = await import('../cli/src/handover.ts');
const { OGRAF_STANDARD, describeOgraf, readOgrafDeclared, typedForSend } = await import('../src/model/ografTyped.ts');

const RUNDOWN = [
  { graphic: 'Strap', label: 'Host' },
  { graphic: 'Bug', label: 'Sponsor' },
  { graphic: 'Strap', label: 'Guest' },
  { graphic: 'Score', label: 'Halftime' },
  { graphic: 'Strap', label: 'Reporter' },
];
const GRAPHICS = ['Strap', 'Bug', 'Score', 'Clock'];
const rows = handoverRows(RUNDOWN, GRAPHICS);

test('the built rows are the rundown by stored label, then a row per graphic it never names', () => {
  assert.deepEqual(rows.map((r) => r.label), ['Host', 'Sponsor', 'Guest', 'Halftime', 'Reporter', 'Clock']);
  // A blank label is stored as its graphic's name, so it is named that way too.
  assert.deepEqual(handoverRows([{ graphic: 'Bug', label: '  ' }], ['Bug']).map((r) => r.label), ['Bug']);
});

test('the shape is checked and normalized: trimmed, a repeated label or pin kept once, nothing empty kept', () => {
  assert.deepEqual(readHandover({}), {});
  assert.deepEqual(readHandover({ folders: [], pins: [] }), {});
  assert.deepEqual(
    readHandover({ folders: [{ name: ' Straps ', cues: ['Host', ' Host', 'Guest'], mode: 'together' }], pins: [{ cue: 'Sponsor' }, { cue: ' Sponsor ' }, { folder: 'Straps' }] }),
    { folders: [{ name: 'Straps', cues: ['Host', 'Guest'], mode: 'together' }], pins: [{ cue: 'Sponsor' }, { folder: 'Straps' }] },
  );
  // One by one is the default and is not written.
  assert.deepEqual(readHandover({ folders: [{ name: 'A', cues: ['Host'], mode: 'manual' }] }), { folders: [{ name: 'A', cues: ['Host'] }] });
  assert.match(readHandover({ folders: 'x' }), /`folders` must be a list/);
  assert.match(readHandover({ folders: [{ name: '', cues: ['Host'] }] }), /Folder 1 needs a name/);
  assert.match(readHandover({ folders: [{ name: 'A', cues: [] }] }), /Folder "A" names no cues/);
  assert.match(readHandover({ folders: [{ name: 'A', cues: ['Host'], mode: 'through' }] }), /Play through \("through"\) is set in the studio/);
  assert.match(readHandover({ folders: [{ name: 'A', cues: ['Host'], mode: 'loud' }] }), /`mode` is "manual" \(One by one\) or "together"/);
  assert.match(readHandover({ pins: [{ cue: 'Host', folder: 'A' }] }), /`pins` must be a list/);
  assert.match(readHandover({ pins: [{ cue: '' }] }), /`pins` must be a list/);
});

test('every label and folder name resolves to exactly one, in pin order', () => {
  const h = readHandover({
    folders: [{ name: 'Straps', cues: ['Reporter', 'Host'] }, { name: 'Breaks', cues: ['Sponsor', 'Halftime'], mode: 'together' }],
    pins: [{ cue: 'Halftime' }, { folder: 'Straps' }, { cue: 'Clock' }],
  });
  assert.deepEqual(resolveHandover(rows, h), {
    folders: [{ name: 'Straps', mode: 'manual', rows: [0, 4] }, { name: 'Breaks', mode: 'together', rows: [1, 3] }],
    pins: [{ kind: 'cue', row: 3 }, { kind: 'folder', folder: 0 }, { kind: 'cue', row: 5 }],
  });
});

test('a name that matches nothing, or more than one, is refused naming it and every match', () => {
  const resolve = (h) => resolveHandover(rows, readHandover(h));
  assert.equal(resolve({ pins: [{ cue: 'Weather' }] }), 'A pin names the cue "Weather", and no cue is labelled that.');
  assert.equal(resolve({ folders: [{ name: 'A', cues: ['Weather'] }] }), 'Folder "A" names the cue "Weather", and no cue is labelled that.');
  assert.equal(resolve({ pins: [{ folder: 'Breaks' }] }), 'A pin names the folder "Breaks", and no folder is named that.');
  assert.equal(resolve({ pins: [{ graphic: 'Weather' }] }), 'A pin names the graphic "Weather", and no graphic is named that.');
  assert.equal(resolve({ pins: [{ cue: 'host' }] }), 'A pin names the cue "host", and no cue is labelled that.', 'matching is exact, case and all');
  const shared = handoverRows([{ graphic: 'Strap', label: 'Sponsor' }, { graphic: 'Bug', label: 'Sponsor' }], ['Strap', 'Bug']);
  assert.equal(
    resolveHandover(shared, readHandover({ pins: [{ cue: 'Sponsor' }] })),
    'A pin names the cue "Sponsor", which 2 cues share: row 1 (Strap) and row 2 (Bug). Give each its own label.',
  );
  // A default row shares its graphic's name with a rundown row labelled the same.
  assert.match(resolveHandover(handoverRows([{ graphic: 'Strap', label: 'Clock' }], ['Strap', 'Clock']), readHandover({ pins: [{ cue: 'Clock' }] })), /row 1 \(Strap\) and row 2 \(Clock\)/);
  assert.equal(resolve({ folders: [{ name: 'A', cues: ['Host'] }, { name: 'A', cues: ['Guest'] }] }), 'Two folders are both named "A". Give each its own name.');
  assert.equal(resolve({ folders: [{ name: 'A', cues: ['Host'] }, { name: 'B', cues: ['Host'] }] }), 'The cue "Host" is in two folders: "A" and "B". A cue is in one folder.');
});

test('each folder gathers its cues where the first of them stands, in rundown order', () => {
  const h = resolveHandover(rows, readHandover({ folders: [{ name: 'Straps', cues: ['Reporter', 'Host', 'Guest'] }, { name: 'Breaks', cues: ['Halftime', 'Clock'] }] }));
  // Host Sponsor Guest Halftime Reporter Clock -> [Host Guest Reporter] Sponsor [Halftime Clock]
  assert.deepEqual(gatheredOrder(rows.length, h), [0, 2, 4, 1, 3, 5]);
  assert.deepEqual(gatheredOrder(3, { folders: [], pins: [] }), [0, 1, 2]);
  // The studio's New folder from selection, folder by folder, puts every cue in the same place.
  let cues = rows.map((_, i) => ({ id: `c${i}` }));
  for (const [j, f] of h.folders.entries()) cues = foldSelection(cues, new Set(f.rows.map((r) => `c${r}`)), `f${j}`);
  assert.deepEqual(cues.map((c) => Number(c.id.slice(1))), gatheredOrder(rows.length, h));
});

const template = (name) => ({ name, type: 'lower-third', resolution: { width: 1920, height: 1080, label: '' }, fps: 50, html: '', css: '', js: '', fields: [], settings: {}, assets: [], layers: [] });
const delivering = GRAPHICS.map((name, i) => ({ id: `lib-${i}`, name, template: template(name) }));
const minted = () => {
  let n = 0;
  return () => `id-${++n}`;
};

test('a delivered production opens with its folders and pins, and no folder is collapsed', () => {
  const request = {
    name: 'Match night',
    cues: RUNDOWN,
    folders: [{ name: 'Straps', cues: ['Host', 'Guest', 'Reporter'] }, { name: 'Breaks', cues: ['Sponsor', 'Halftime'], mode: 'together' }],
    pins: [{ cue: 'Sponsor' }, { folder: 'Breaks' }, { graphic: 'Bug' }, { graphic: 'Strap' }, { cue: 'Clock' }],
  };
  const show = deliveredProduction({ id: 'p', at: '2026-12-15T10:00:00.000Z', request, graphics: delivering, mintId: minted() });
  assert.deepEqual(show.cues.map((c) => c.label), ['Host', 'Guest', 'Reporter', 'Sponsor', 'Halftime', 'Clock']);
  const [straps, breaks] = show.folders;
  assert.deepEqual(show.folders, [{ id: straps.id, name: 'Straps', mode: 'manual' }, { id: breaks.id, name: 'Breaks', mode: 'together' }]);
  assert.ok(show.folders.every((f) => !('collapsed' in f)));
  assert.deepEqual(show.cues.map((c) => c.folderId ?? null), [straps.id, straps.id, straps.id, breaks.id, breaks.id, null]);
  const byLabel = (label) => show.cues.find((c) => c.label === label).id;
  assert.deepEqual(show.profile, { v: 1, arrange: {}, pinnedGraphics: ['Bug', 'Strap'], pinnedItems: [{ kind: 'cue', id: byLabel('Sponsor') }, { kind: 'folder', id: breaks.id }, { kind: 'cue', id: byLabel('Clock') }] });
});

test('a delivery without folders or pins builds exactly the record it always did', () => {
  const show = deliveredProduction({ id: 'p', at: '2026-12-15T10:00:00.000Z', request: { name: 'Plain', cues: RUNDOWN }, graphics: delivering, mintId: minted() });
  assert.equal('folders' in show, false);
  assert.equal('profile' in show, false);
  assert.ok(show.cues.every((c) => !('folderId' in c)));
  // Folders alone write no profile: an empty profile is no profile.
  const foldersOnly = deliveredProduction({ id: 'p', at: '2026-12-15T10:00:00.000Z', request: { name: 'F', cues: RUNDOWN, folders: [{ name: 'A', cues: ['Host'] }] }, graphics: delivering, mintId: minted() });
  assert.equal('profile' in foldersOnly, false);
});

test('folders and pins on an add to an existing production are refused, with nothing to write', () => {
  const added = addedToProduction({ show: { name: 'Running show', graphics: [], cues: [] }, at: '2026-12-15T10:00:00.000Z', request: { name: 'Running show', cues: RUNDOWN.slice(0, 1), pins: [{ cue: 'Host' }] }, graphics: delivering.slice(0, 1), mintId: minted() });
  assert.equal(added.ok, false);
  assert.match(added.reason, /folders and pins come with a new production/);
});

test('the CLI copy gives the same answers as the studio and the server', () => {
  const cases = [
    {},
    { folders: [{ name: 'Straps', cues: ['Host', 'Guest'] }], pins: [{ cue: 'Sponsor' }, { folder: 'Straps' }] },
    { pins: [{ cue: 'Weather' }] },
    { pins: [{ folder: 'Nope' }] },
    { pins: [{ graphic: 'Bug' }, { graphic: ' Bug ' }] },
    { pins: [{ graphic: 'Nope' }] },
    { pins: [{ graphic: 'Bug', cue: 'Sponsor' }] },
    { folders: [{ name: 'A', cues: ['Host'] }, { name: 'A', cues: ['Guest'] }] },
    { folders: [{ name: 'A', cues: ['Host'] }, { name: 'B', cues: ['Host'] }] },
    { folders: [{ name: 'A', cues: ['Host'], mode: 'through' }] },
    { folders: [{ name: 'A', cues: [] }] },
    { pins: 'x' },
  ];
  const shared = [{ graphic: 'Strap', label: 'Sponsor' }, { graphic: 'Bug', label: 'Sponsor' }];
  for (const [rundown, graphics] of [[RUNDOWN, GRAPHICS], [shared, ['Strap', 'Bug']]]) {
    for (const raw of [...cases, { pins: [{ cue: 'Sponsor' }] }]) {
      const read = readHandover(raw);
      const studio = typeof read === 'string' ? read : resolveHandover(handoverRows(rundown, graphics), read);
      const answer = typeof studio === 'string' ? studio : null;
      assert.equal(handoverProblem(raw, rundown, graphics), answer, JSON.stringify(raw));
      assert.equal(cli.handoverProblem(raw, rundown, graphics), answer, JSON.stringify(raw));
    }
  }
  assert.deepEqual(cli.readHandover(cases[1]), readHandover(cases[1]));
  assert.equal(cli.handoverProblem({ pins: [{ cue: 'Host' }] }, [], GRAPHICS), handoverProblem({ pins: [{ cue: 'Host' }] }, [], GRAPHICS));
});

// ── The studio's pack reader (packs/graphicsPack.ts parsePack) ──────────────────────────────────

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'production-handover-'));
after(() => rmSync(dir, { recursive: true, force: true }));

/** parsePack, bundled for Node over an in-memory localStorage (as scripts/cue-colour.test.mjs). */
async function packReader() {
  const entry = path.join(dir, 'entry.ts');
  writeFileSync(entry, `export { parsePack } from ${JSON.stringify(path.join(root, 'src/packs/graphicsPack.ts'))};`);
  const bundle = await rolldown({ input: entry, platform: 'node', plugins: [rawSuffix], logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  const file = path.join(dir, 'reader.mjs');
  writeFileSync(file, output[0].code);
  const stored = new Map();
  globalThis.localStorage ??= { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, String(v)), removeItem: (k) => stored.delete(k), key: (i) => [...stored.keys()][i] ?? null, get length() { return stored.size; } };
  return (await import(pathToFileURL(file).href)).parsePack;
}

const packGraphic = (name) => ({
  name, type: 'lower-third', layer: 20,
  html: '<p id="f0"></p><script>window.SPXGCTemplateDefinition={"DataFields":[{"field":"f0","ftype":"textfield","title":"Name","value":""}]}</script>', css: '', js: 'window.play=()=>{}',
});
const packFile = (extra) => JSON.stringify({ format: 'noacg-pack', version: 1, name: 'Match night', graphics: GRAPHICS.map(packGraphic), cues: RUNDOWN, ...extra });

test('a pack file with folders and pins reads with them; one naming a missing or shared label is refused by name', async () => {
  const parsePack = await packReader();
  const folders = [{ name: 'Straps', cues: ['Host', 'Guest'] }, { name: 'Breaks', cues: ['Sponsor', 'Halftime'], mode: 'together' }];
  const pins = [{ cue: 'Sponsor' }, { folder: 'Breaks' }, { cue: 'Clock' }];
  const read = parsePack(packFile({ folders, pins }));
  assert.equal(read.error, null);
  assert.deepEqual([read.pack.folders, read.pack.pins], [folders, pins]);
  // A pack without them reads exactly as before.
  const plain = parsePack(packFile({})).pack;
  assert.ok(!('folders' in plain) && !('pins' in plain));

  assert.equal(parsePack(packFile({ pins: [{ cue: 'Weather' }] })).error, 'A pin names the cue "Weather", and no cue is labelled that.');
  assert.match(parsePack(packFile({ cues: [{ graphic: 'Strap', label: 'Sponsor' }, { graphic: 'Bug', label: 'Sponsor' }], pins: [{ cue: 'Sponsor' }] })).error, /which 2 cues share: row 1 \(Strap\) and row 2 \(Bug\)/);
  // A cue's length is read in either form, and one that cannot be read refuses the file.
  const cues = (duration) => [{ label: 'Host', duration }];
  assert.equal(parsePack(packFile({ cues: [{ graphic: 'Strap', label: 'Host', duration: 8 }] })).pack.rundown[0].duration, 8);
  assert.equal(parsePack(packFile({ cues: undefined, graphics: [{ ...packGraphic('Strap'), cues: cues(2.5) }] })).pack.graphics[0].cues[0].duration, 2.5);
  assert.match(parsePack(packFile({ cues: [{ graphic: 'Strap', label: 'Host', duration: '0:30' }] })).error, /“Host”: `duration` must be/);
  assert.match(parsePack(packFile({ cues: undefined, graphics: [{ ...packGraphic('Strap'), cues: cues(0) }] })).error, /“Host”: `duration` must be/);
  assert.match(parsePack(packFile({ cues: undefined, pins: [{ cue: 'Strap' }] })).error, /need the rundown \(`cues`\)/);
  assert.match(parsePack(packFile({ folders: [{ name: 'A', cues: ['Host'], mode: 'through' }] })).error, /Play through/);
});

// ── The export half (packs/graphicsPack.ts buildPack, #3635) ─────────────────────────────────────

/** The store, the profile's pin writer and the pack, bundled for Node over an in-memory localStorage. */
async function packStore() {
  const entry = path.join(dir, 'store-entry.ts');
  writeFileSync(entry, [
    `export * from ${JSON.stringify(path.join(root, 'src/model/shows.ts'))};`,
    `export { withPinnedGraphic, withPinnedItem } from ${JSON.stringify(path.join(root, 'src/model/profile.ts'))};`,
    `export { buildPack, parsePack, packLeftOutNote, packMissingParts } from ${JSON.stringify(path.join(root, 'src/packs/graphicsPack.ts'))};`,
  ].join('\n'));
  const bundle = await rolldown({ input: entry, platform: 'node', plugins: [rawSuffix], logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  const file = path.join(dir, `store-${Date.now()}.mjs`);
  writeFileSync(file, output[0].code);
  const stored = new Map();
  globalThis.localStorage ??= { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, String(v)), removeItem: (k) => stored.delete(k), key: (i) => [...stored.keys()][i] ?? null, get length() { return stored.size; } };
  return import(pathToFileURL(file).href);
}

const storeTemplate = (name) => ({
  name, type: 'lower-third', html: '<p id="f0"></p><script>window.SPXGCTemplateDefinition={"DataFields":[{"field":"f0","ftype":"textfield","title":"Name","value":""}]}</script>', css: '', js: 'window.play=()=>{}',
  assets: [], fields: [{ field: 'f0', ftype: 'textfield', title: 'Name', value: '' }], resolution: { width: 1920, height: 1080 }, fps: 50,
});

/** A production of `labels` over Strap and Bug (alternating), with `folders` ({ name, labels, mode })
 *  made by the studio's own New folder from selection and `pins` (cue labels or 'folder:<name>'). */
function production(store, name, labels, folders = [], pins = []) {
  const show = store.createShowNamed(name);
  store.addGraphicToShow(show.id, storeTemplate('Strap'));
  store.addGraphicToShow(show.id, storeTemplate('Bug'));
  const read = () => store.loadShows().find((s) => s.id === show.id);
  const [strap, bug] = read().graphics;
  assert.equal(store.setShowCues(show.id, labels.map((label, i) => ({ sourceId: (i % 2 ? bug : strap).id, label, values: {} }))).error, null);
  const folderIds = new Map();
  for (const f of folders) {
    const ids = read().cues.filter((c) => f.labels.includes(c.label)).map((c) => c.id);
    const made = store.addFolderFromSelection(show.id, ids, f.name);
    assert.equal(made.error, null);
    if (f.mode) assert.equal(store.setFolderMode(show.id, made.folderId, f.mode).error, null);
    folderIds.set(f.name, made.folderId);
  }
  let profile = read().profile;
  for (const p of pins) {
    if (p.startsWith('graphic:')) { profile = store.withPinnedGraphic(profile, p.slice(8), true, ['Strap', 'Bug']); continue; }
    const item = p.startsWith('folder:') ? { kind: 'folder', id: folderIds.get(p.slice(7)) } : { kind: 'cue', id: read().cues.find((c) => c.label === p).id };
    profile = store.withPinnedItem(profile, item, true);
  }
  if (profile) assert.equal(store.setShowProfile(show.id, profile).refused, false);
  return read();
}

test('an exported production carries its folders and pins, and its own import reads them back', async () => {
  const store = await packStore();
  const show = production(store, 'Round trip', ['Open', 'Host', 'Guest', 'Ad', 'Score'],
    [{ name: 'People', labels: ['Host', 'Guest'] }, { name: 'Break', labels: ['Ad', 'Score'], mode: 'together' }],
    ['Score', 'folder:People', 'graphic:Bug', 'Open']);
  const left = [];
  const file = await store.buildPack(show, (lines) => left.push(...lines));
  assert.deepEqual(file.folders, [{ name: 'People', cues: ['Host', 'Guest'] }, { name: 'Break', cues: ['Ad', 'Score'], mode: 'together' }]);
  assert.deepEqual(file.pins, [{ cue: 'Score' }, { folder: 'People' }, { cue: 'Open' }, { graphic: 'Bug' }]);
  assert.deepEqual(left, []);
  const { pack, error } = store.parsePack(JSON.stringify(file));
  assert.equal(error, null);
  assert.deepEqual([pack.folders, pack.pins], [file.folders, file.pins]);
  // Install gathers nothing: the folders already stand together, so the rows keep their order.
  const resolved = resolveHandover(handoverRows(pack.rundown, pack.graphics.map((g) => g.template.name)), pack);
  assert.deepEqual(gatheredOrder(pack.rundown.length, resolved), [0, 1, 2, 3, 4]);
});

test('folders and pins naming a shared label are left out and named, so the export\'s own import accepts it', async () => {
  const store = await packStore();
  // Two cues labelled Host, both in one folder; a pin on one of them, and one on that folder.
  const show = production(store, 'Shared', ['Host', 'Host', 'Guest', 'Close'],
    [{ name: 'Hosts', labels: ['Host'] }, { name: 'Others', labels: ['Guest'] }],
    ['Host', 'Guest', 'folder:Hosts', 'folder:Others', 'Close']);
  const left = [];
  const file = await store.buildPack(show, (lines) => left.push(...lines));
  assert.equal(store.parsePack(JSON.stringify(file)).error, null);
  assert.deepEqual(file.folders, [{ name: 'Others', cues: ['Guest'] }]);
  assert.deepEqual(file.pins, [{ cue: 'Guest' }, { folder: 'Others' }, { cue: 'Close' }]);
  assert.deepEqual(left, ['folder “Hosts” (shared cue label)', 'pin “Host” (shared cue label)']);
  assert.equal(store.packLeftOutNote(left), 'Left out: folder “Hosts” (shared cue label) and pin “Host” (shared cue label).');
  assert.equal(store.packLeftOutNote(['a', 'b', 'c', 'd']), 'Left out: a, b and 2 more.');
  assert.equal(store.packLeftOutNote([]), '');
});

test('the note names every whole part the file has no place for, and where a full copy is made (#5410)', async () => {
  const store = await packStore();
  const note = (show, left) => store.packLeftOutNote(left ?? [], store.packMissingParts(show));
  const full = ' For a copy with everything, use “Duplicate production” in its menu on Home.';
  assert.equal(note({}), '');
  assert.equal(note({ datasets: [], dashboardPages: [], sources: [], questions: [] }), '');
  assert.equal(note({ datasets: [{}] }), `Left out: 1 table.${full}`);
  assert.equal(note({ datasets: [{}], dashboardPages: [{}] }), `Left out: 1 table and the dashboard.${full}`);
  assert.equal(note({ datasets: [{}, {}], dashboardPages: [{}, {}], sources: [{}], questions: [{}, {}] }, ['a', 'b', 'c']),
    `Left out: 2 tables, the dashboard, 1 linked data source and 2 audience questions.${full} Also left out: a, b and 1 more.`);
  // Each of them is in a duplicate, and in no file.
  const show = production(store, 'Full', ['One']);
  const parts = { datasets: [{ id: 't', name: 'T', kind: 'generic', columns: [], rows: [] }], dashboardPages: [{ id: 'first', name: '', groups: [] }], sources: [{ id: 's' }], questions: [{ id: 'q' }] };
  store.upsertShows([{ ...show, ...parts }]);
  const copy = store.duplicateShowChecked(show.id).show;
  const file = await store.buildPack({ ...show, ...parts });
  for (const part of Object.keys(parts)) {
    assert.deepEqual(copy[part], parts[part]);
    assert.ok(!(part in file));
  }
});

test('an exported cue keeps its timed end and its folder delay, and the import reads them back', async () => {
  const store = await packStore();
  const show = production(store, 'Timed', ['Out', 'Next', 'Both', 'Manual']);
  Object.assign(show.cues[0], { auto: { after: 8, then: 'out' } });
  Object.assign(show.cues[1], { auto: { after: 2.5, then: 'next' }, delayMs: 300 });
  Object.assign(show.cues[2], { auto: { after: 90, then: 'out-next' } });
  const left = [];
  const file = await store.buildPack(show, (lines) => left.push(...lines));
  assert.deepEqual(left, []);
  const extras = ({ duration, ends, delayMs }) => JSON.parse(JSON.stringify({ duration, ends, delayMs }));
  const want = [
    { duration: 8 },
    { ends: { after: 2.5, then: 'next' }, delayMs: 300 },
    { ends: { after: 90, then: 'out-next' } },
    {},
  ];
  assert.deepEqual(file.cues.map(extras), want);
  assert.equal(file.version, 1, 'additive: an older build still opens the file');
  const { pack, error } = store.parsePack(JSON.stringify(file));
  assert.equal(error, null);
  assert.deepEqual(pack.rundown.map(extras), want);
});

test('a pack cue whose timing cannot be read refuses the file, naming the cue', async () => {
  const store = await packStore();
  const file = await store.buildPack(production(store, 'Bad', ['Open', 'Host']));
  const refusal = (extra) => store.parsePack(JSON.stringify({ ...file, cues: [{ ...file.cues[0], ...extra }] })).error;
  assert.match(refusal({ ends: { after: 0, then: 'next' } }), /“Open”: `ends` must be/);
  assert.match(refusal({ ends: { after: 5, then: 'later' } }), /“Open”: `ends` must be/);
  assert.match(refusal({ ends: null }), /“Open”: `ends` must be/);
  assert.match(refusal({ duration: 5, ends: { after: 5, then: 'next' } }), /both `duration` and `ends`/);
  assert.match(refusal({ delayMs: 10_001 }), /`delayMs` must be from 0 to 10000/);
  assert.equal(refusal({ ends: { after: 5, then: 'out' }, delayMs: 0 }), null);
  // The install puts Bug's row after the last cue, and a graphic's own cues apart from each other.
  const next = { after: 5, then: 'next' };
  assert.match(refusal({ ends: next }), /“Open” takes the next cue. The pack lists no cue after it, but installed it would be “Bug”/);
  // A folder gathers its cues, so another cue can come after the timed one than the file lists.
  const [open] = file.cues;
  const foldered = (cues, folders) => store.parsePack(JSON.stringify({ ...file, cues, folders })).error;
  const close = { ...open, label: 'Close' };
  assert.match(foldered([{ ...open, ends: next }, close], [{ name: 'F', cues: ['Open', 'Bug'] }]), /lists “Close” after it, but installed it would be “Bug”/);
  assert.equal(foldered([{ ...open, ends: next }, close], [{ name: 'F', cues: ['Open', 'Close'] }]), null);
  // One that only a press takes is passed by in the file and after the install.
  const mark = { ...close, onlyPressed: true };
  assert.match(refusal({ ends: next, onlyPressed: undefined }), /installed it would be “Bug”/);
  assert.match(foldered([{ ...open, ends: next }, mark], []), /lists no cue after it, but installed it would be “Bug”/);
  const kept = store.parsePack(JSON.stringify({ ...file, cues: [{ ...open, ends: next }, mark, { ...open, label: 'Last' }] }));
  assert.deepEqual([kept.error, kept.pack.rundown.map((c) => c.onlyPressed)], [null, [undefined, true, undefined]]);
  const asks = store.parsePack(JSON.stringify({ ...file, cues: [{ ...open, askFirst: true }, { ...close, askFirst: 'later' }, { ...open, label: 'Last' }] }));
  assert.deepEqual([asks.error, asks.pack.rundown.map((c) => c.askFirst)], [null, [true, true, undefined]], 'an unknown value asks too');
  const own = (cue) => store.parsePack(JSON.stringify({ ...file, cues: undefined, graphics: [{ ...file.graphics[0], cues: [{ label: 'Own', ...cue }] }] })).error;
  assert.match(own({ ends: next }), /“Own”: `ends` needs the top-level rundown/);
  assert.match(own({ delayMs: 300 }), /“Own”: `delayMs` needs the top-level rundown/);
});

test('an ending never takes a cue after the import that it would not take before it', async () => {
  const store = await packStore();
  const build = async (show) => {
    const left = [];
    const file = await store.buildPack(show, (lines) => left.push(...lines));
    return { timing: file.cues.map(({ duration, ends }) => duration ?? ends?.then ?? null), left };
  };
  // A timed end never takes a cue with typed data; an older build would import it as a plain one.
  const typed = production(store, 'Typed', ['A', 'B', 'C']);
  typed.cues[0].auto = { after: 5, then: 'out-next' };
  typed.cues[1].auto = { after: 6, then: 'next' };
  declare(typed);
  typed.cues[1].typed = typedValues({ score: 1 });
  assert.deepEqual(await build(typed), { timing: [5, 'next', null], left: ['Next cue after “A”'] });
  // The import adds a row for a graphic with no cue, after a last cue that took nothing.
  const uncued = production(store, 'Uncued', ['A']);
  uncued.cues[0].auto = { after: 5, then: 'next' };
  assert.deepEqual(await build(uncued), { timing: [null], left: ['Next cue after “A”'] });
  // With every graphic in the rundown the last cue keeps its ending as it is.
  const last = production(store, 'Last', ['A', 'B']);
  last.cues[1].auto = { after: 5, then: 'next' };
  assert.deepEqual(await build(last), { timing: [null, 'next'], left: [] });
  // A timing a later version wrote is named, not dropped.
  last.cues[1].auto = { after: 5, then: 'later' };
  assert.deepEqual(await build(last), { timing: [null, null], left: ['timing of “B”'] });
});

test('the export names what a pack never carries: cues that are not graphics', async () => {
  const store = await packStore();
  const show = production(store, 'Others', ['Open', 'Host']);
  show.cues.push({ id: 'clip', sourceId: 'gone', source: 'playout', label: 'Clip', values: {} });
  const left = [];
  await store.buildPack(show, (lines) => left.push(...lines));
  show.cues.push({ id: 'osc', sourceId: '', source: 'control', label: 'Lights', values: {} });
  const file = await store.buildPack(show, (lines) => left.push(...lines));
  assert.deepEqual(left, ['1 cue that is not a graphic', '2 cues that are not graphics']);
  assert.equal(file.cues.length, 2);
});

const MANIFEST = { id: 'g', name: 'G', main: 'g.mjs', supportsRealTime: true, supportsNonRealTime: false, schema: { type: 'object', properties: {
  score: { type: 'number' }, live: { type: 'boolean' }, teams: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, score: { type: 'number' } } } },
} } };
const typedValues = (values) => ({ v: 1, kind: 'values', standard: OGRAF_STANDARD.commit, schema: describeOgraf(MANIFEST).schema, values });
/** What an imported HTML graphic keeps of its OGraf package. */
const declare = (show) => { for (const g of show.graphics) g.template.ograf = { v: 1, manifest: MANIFEST }; };
const typedArgs = { v: 1, actions: { reveal: { schema: 'def', args: { fast: true } } } };

test('a cue keeps its shortcut and its typed OGraf data through export and import (#4116)', async () => {
  const store = await packStore();
  const show = production(store, 'Typed trip', ['Open', 'Host', 'Close', 'Plain']);
  declare(show);
  const want = [
    { hotkey: 'shift+f', typed: typedValues({ teams: [{ name: 'A', score: 3 }], live: true }), typedArgs },
    { hotkey: 'ctrl+@KeyL:L' },
    { typed: typedValues({ score: 0 }) },
    {},
  ];
  want.forEach((extra, i) => Object.assign(show.cues[i], structuredClone(extra)));
  const extras = ({ hotkey, typed, typedArgs: args }) => JSON.parse(JSON.stringify({ hotkey, typed, typedArgs: args }));
  const left = [];
  const file = await store.buildPack(show, (lines) => left.push(...lines));
  assert.deepEqual(left, []);
  assert.equal(file.version, 1, 'additive: an older build still opens the file');
  const { pack, error } = store.parsePack(JSON.stringify(file));
  assert.equal(error, null);
  assert.deepEqual(pack.rundown.map(extras), want);
  // What Take sends is what the original's Take sent: the declaration travels with the graphic.
  const sent = (cue, template) => typedForSend(cue, readOgrafDeclared(template.ograf), new Map());
  const original = sent(show.cues[0], show.graphics[0].template);
  assert.equal(original.status, 'ok');
  assert.deepEqual(sent(pack.rundown[0], pack.graphics[0].template), original);
  // Installed through the same one write, past the gate that keeps typed data its writer's.
  const made = store.createShowNamed('Installed');
  store.addGraphicToShow(made.id, storeTemplate('Strap'));
  const [strap] = store.loadShows().find((s) => s.id === made.id).graphics;
  assert.equal(store.setShowCues(made.id, pack.rundown.map((c) => ({ ...c, sourceId: strap.id }))).error, null);
  assert.deepEqual(store.loadShows().find((s) => s.id === made.id).cues.map(extras), want);
});

test('a shortcut the dialog refuses, or typed data this build cannot read, is named on export and refused on import', async () => {
  const store = await packStore();
  const show = production(store, 'Refused', ['Open', 'Host', 'Close']);
  declare(show);
  show.cues[0].hotkey = 'r';
  show.cues[1].typed = { ...typedValues({}), v: 2 };
  show.cues[2].typedArgs = { v: 2 };
  const left = [];
  const file = await store.buildPack(show, (lines) => left.push(...lines));
  assert.deepEqual(left, ['shortcut of “Open”', 'typed data of “Host”', 'typed data of “Close”']);
  assert.equal(store.parsePack(JSON.stringify(file)).error, null);
  const refusal = (extra) => store.parsePack(JSON.stringify({ ...file, cues: [{ ...file.cues[0], ...extra }] })).error;
  for (const key of ['r', 'shift+r', '0', '@KeyR:Q', '@Space:Space', '@Escape:Escape', '@Tab:Tab', '@Enter:Enter', '@Delete:Delete', '@F5:F5', 'ctrl+@KeyC:C', 'ctrl+alt+@KeyB:B', '@Numpad0:Num0', '@Slash:/', '@Digit5:9', '@F2:V', '@F2:Dead', '@Numpad5:Dead', '@Numpad5:Space', '@NumpadAdd:r', '@NumpadAdd:/', '@NumpadDecimal:/', '@NumpadComma:R', '@NumpadEqual:0', 'nonsense', 5]) {
    assert.match(refusal({ hotkey: key }) ?? `${key} was taken`, /^The cue “Open”: /);
  }
  for (const key of ['v', 'shift+f', '1', '@BracketLeft:Å', '@F2:F2', 'ctrl+shift+@KeyK:K', '@Equal:´', '@Equal:Equal', 'shift+@Period:Colon', '@NumpadAdd:Num+', '@NumpadDivide:Num/']) assert.equal(refusal({ hotkey: key }), null, key);
  // What the dialog gave before issue #5340, under its older names, still opens and is still written.
  const before = ['@Equal:Dead', 'shift+@BracketRight:Dead', '@NumpadAdd:+', '@NumpadSubtract:-', '@NumpadMultiply:*', '@NumpadDecimal:,', '@NumpadDecimal:.', '@NumpadDecimal:Delete', 'ctrl+@NumpadDivide:/', 'alt+@NumpadDivide:/', 'ctrl+@KeyR:R', 'ctrl+shift+@KeyR:R', 'ctrl+@PageUp:PageUp', 'ctrl+@PageDown:PageDown'];
  for (const key of before) {
    assert.equal(refusal({ hotkey: key }), null, key);
    const named = [];
    const again = await store.buildPack({ ...show, cues: [{ ...show.cues[0], hotkey: key }] }, (lines) => named.push(...lines));
    assert.deepEqual([named, again.cues[0].hotkey], [[], key]);
  }
  assert.match(refusal({ typed: { v: 1 } }), /“Open”: its typed data cannot be read/);
  assert.match(refusal({ typedArgs: { v: 2 } }), /“Open”: its typed data cannot be read/);
  // Typed values on a graphic that declares no data could never be taken.
  delete show.graphics[1].template.ograf;
  show.cues[1].typed = typedValues({ score: 1 });
  left.length = 0;
  await store.buildPack(show, (lines) => left.push(...lines));
  assert.deepEqual(left, ['shortcut of “Open”', 'typed data of “Host”', 'typed data of “Close”']);
  const bare = file.graphics.map((g) => ({ ...g, ograf: undefined }));
  assert.match(store.parsePack(JSON.stringify({ ...file, graphics: bare, cues: [{ ...file.cues[0], typed: typedValues({}) }] })).error, /“Open”: “Strap” takes no typed data/);
  const own = store.parsePack(JSON.stringify({ ...file, cues: undefined, graphics: [{ ...file.graphics[0], cues: [{ label: 'Own', hotkey: 'v' }] }] })).error;
  assert.match(own, /“Own”: `hotkey`, `typed` and `typedArgs` need the top-level rundown/);
});

test('a production without folders or pins exports exactly the file it always did', async () => {
  const store = await packStore();
  const show = production(store, 'Plain', ['Open', 'Host']);
  const file = await store.buildPack(show);
  assert.deepEqual(Object.keys(file), ['format', 'version', 'name', 'description', 'graphics', 'cues']);
  assert.equal(file.version, 1);
});

test('the export names the adjustments a pack never carries, a graphic default or one cue’s', async () => {
  const store = await packStore();
  for (const at of ['graphics', 'cues']) {
    const show = production(store, `Moved ${at}`, ['Open', 'Host']);
    show[at][0].adjust = { v: 1, place: 'br' };
    const left = [];
    const file = await store.buildPack(show, (lines) => left.push(...lines));
    assert.deepEqual(left, ['the cues’ adjustments']);
    assert.ok(!JSON.stringify(file).includes('"adjust"'));
  }
});
