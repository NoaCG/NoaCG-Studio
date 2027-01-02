// covers: src/components/{editorFoundation/EditorFoundation,save/{SaveControls,SaveDialogs}}.tsx
// focus
//
// The graphics-pack ROUND TRIP (src/packs/graphicsPack.ts buildPack + the export dialog's
// download): one spec drives export -> re-import through the real UI, plus the shipped Fight Night
// pack's install (rundown order included) - so the format owner and both UI ends select it,
// unioning with the pack-import covers lines.
// covers: src/{packs/**,components/home/{ProductionExportDialog.tsx,sections/ProductionsSection.tsx}}
//
// The pack CONTENT and its builder: the sample-import test drives the built file end to
// end (import gate included), so editing a pack graphic or the assembler selects it.
// covers: {packs/**,public/packs/**,scripts/build-production-pack.mjs}
// covers: src/components/home/ProductionShell.tsx

import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { bootstrapGraphic, openWorkingGraphicInEditor } from './_create';
import { settleDurableWrites } from './_durable';
import { installDoor } from './_door';

// This file serves documents the app does not boot; they need the door too (e2e/_door.ts).
test.beforeEach(({ context }) => installDoor(context));

// The graphics-pack ROUND TRIP and the Fight Night pack (src/packs/graphicsPack.ts,
// docs/GRAPHICS_PACKS.md, docs/FIGHT_NIGHT_PACK_PLAN.md): any production exports as one
// re-importable .noacgpack.json - rundown included, as the format's top-level ordered cue
// list - and the Fight Night pack file installs whole through the same door the
// Uutishuone spec (pack-import.spec.ts) covers. Everything here runs offline.

const FIGHT_NIGHT = fileURLToPath(new URL('../public/packs/fight-night.noacgpack.json', import.meta.url));

test('a production exports as a graphics pack and imports back with its rundown intact', async ({ page }) => {
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  await openWorkingGraphicInEditor(page);
  await page.getByTestId('save-graphic').click();
  await page.getByTestId('save-name').fill('Anchor L3');
  await page.getByTestId('save-confirm').click();
  await expect(page.getByTestId('save-dialog')).toBeHidden();

  // A production with one graphic and one edited cue - the data the round trip must carry.
  await page.getByTestId('open-home').click();
  await page.getByTestId('home-nav-productions').click();
  await page.getByTestId('new-production-name').fill('Pack Origin');
  await page.getByTestId('new-production').click();
  await expect(page.getByTestId('production-page')).toBeVisible();
  await page.getByTestId('add-graphic-pick').selectOption({ label: 'Anchor L3' });
  await page.getByTestId('add-graphic').click();
  await expect(page.getByTestId('cue-list').locator('.pd-cue')).toHaveCount(1);
  await page.getByTestId('cue-label').fill('Anna Pack');
  await page.getByTestId('cue-note').fill('after the intro');
  await page.getByTestId('cue-field-f0').fill('Anna Andersson');
  await expect(page.getByTestId('cue-list').locator('.pd-cue').first()).toContainText('Anna Pack');

  // Cue edits are a DRAFT that debounces into the Show record - the export reads the
  // RECORD, so wait until the typed value has actually landed before leaving the page.
  await expect
    .poll(async () =>
      page.evaluate(async () => {
        const { loadShows } = await __noacgImport('/src/model/shows.ts');
        return loadShows().find((s) => s.name === 'Pack Origin')?.cues?.[0]?.values.f0 ?? null;
      }),
    )
    .toBe('Anna Andersson');
  const originalId = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return loadShows().find((s) => s.name === 'Pack Origin')?.id ?? null;
  });

  await settleDurableWrites(page);
  await page.getByTestId('production-home').click();
  await page.getByTestId('home-nav-productions').click();

  // Export the pack from the export dialog - the format's export half.
  await page.getByTestId('export-production-row').click();
  await expect(page.getByTestId('production-export-dialog')).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('prod-export-pack').click(),
  ]);
  expect(download.suggestedFilename()).toBe('pack-origin.noacgpack.json');
  const packText = readFileSync(await download.path(), 'utf8');
  const pack = JSON.parse(packText);
  expect(pack.format).toBe('noacg-pack');
  expect(pack.version).toBe(1);
  expect(pack.graphics).toHaveLength(1);
  expect(pack.cues).toHaveLength(1); // the rundown exports as the top-level ordered list
  expect(pack.cues[0]).toMatchObject({ graphic: 'Anchor L3', label: 'Anna Pack' });
  expect(pack.cues[0].values.f0).toBe('Anna Andersson');
  await page.getByRole('button', { name: 'Close' }).click();

  // Import it back through the pack door (the same parser and gate every pack uses).
  await page.getByTestId('import-pack-card').getByTestId('import-pack-file').setInputFiles({
    name: 'pack-origin.noacgpack.json',
    mimeType: 'application/json',
    buffer: Buffer.from(packText),
  });
  await expect(page.getByTestId('production-page')).toBeVisible();
  await expect(page.getByTestId('cue-list').locator('.pd-cue')).toHaveCount(1);
  await expect(page.getByTestId('cue-list').locator('.pd-cue').first()).toContainText('Anna Pack');

  const imported = await page.evaluate(async (origin) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find((s) => s.name === 'Pack Origin' && s.id !== origin);
    if (!show) return null;
    return {
      graphics: show.graphics.length,
      graphicName: show.graphics[0]?.name,
      linked: Boolean(show.graphics[0]?.graphicId),
      cueLabel: show.cues?.[0]?.label,
      cueNote: show.cues?.[0]?.note,
      f0: show.cues?.[0]?.values.f0,
    };
  }, originalId);
  expect(imported).toEqual({
    graphics: 1,
    graphicName: 'Anchor L3',
    linked: true, // the imported graphic landed as an editable LIBRARY record
    cueLabel: 'Anna Pack',
    cueNote: 'after the intro',
    f0: 'Anna Andersson',
  });
});

test('the Fight Night pack installs whole: 12 graphics, the 19-cue rundown in show order', async ({ page }) => {
  // This is the pack's real gate: install runs every graphic through validateTemplate -
  // one failure refuses the whole pack, so this test failing names the culprit.
  await page.goto('/app#/home/productions');
  const card = page.getByTestId('import-pack-card');
  await expect(card).toBeVisible();
  await expect(card.getByTestId('import-pack-adjust')).toHaveText('Cue adjustments are not in a package.');
  await card.getByTestId('import-pack-file').setInputFiles(FIGHT_NIGHT);

  await expect(page.getByTestId('production-page')).toBeVisible();
  await expect(page.getByTestId('production-page')).toContainText('Fight Night');
  await expect(page.getByTestId('cue-list').locator('.pd-cue')).toHaveCount(19);

  const installed = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find((s) => s.name === 'Fight Night');
    if (!show) return null;
    const byId = new Map(show.graphics.map((g) => [g.id, g.name]));
    return {
      graphics: show.graphics.length,
      layers: show.graphics.map((g) => g.layer),
      cueLabels: (show.cues ?? []).slice(0, 4).map((c) => c.label),
      // The rundown interleaves graphics (the whole point of the top-level cue list):
      // both fight-bug cues air the SAME pool graphic, rounds apart.
      bugCues: (show.cues ?? []).filter((c) => byId.get(c.sourceId) === 'Fight bug').length,
      roundTwoAfterStats:
        (show.cues ?? []).findIndex((c) => c.label === 'Round 2 - bug up') >
        (show.cues ?? []).findIndex((c) => c.label === 'Mid-fight stats'),
    };
  });
  expect(installed).toEqual({
    graphics: 12,
    layers: [5, 6, 7, 8, 9, 10, 12, 14, 15, 16, 17, 19],
    cueLabels: ['Opening slate', 'Main card rundown', 'Wipe to bout 1', 'Bout 1 - matchup'],
    bugCues: 2,
    roundTwoAfterStats: true,
  });
});

test('a pack with two folders and three pins installs and opens with them, and one naming a missing cue is refused by name', async ({ page }) => {
  // The agent's hand-over (docs/work-specs/show-control-surfaces/spec.md AC-6): folders and pins
  // beside the rundown, by cue label and folder name, installed as the studio's own folders and pins.
  const fight = JSON.parse(readFileSync(FIGHT_NIGHT, 'utf8'));
  const [slate, card, matchup] = fight.graphics;
  const handover = {
    format: 'noacg-pack',
    version: 1,
    name: 'Handed over',
    description: '',
    graphics: [slate, card, matchup],
    cues: [
      { graphic: slate.name, label: 'Open' },
      { graphic: matchup.name, label: 'Bout 1' },
      { graphic: card.name, label: 'Card' },
      { graphic: matchup.name, label: 'Bout 2' },
    ],
    folders: [{ name: 'Bouts', cues: ['Bout 2', 'Bout 1'] }, { name: 'Show', cues: ['Open', 'Card'], mode: 'together' }],
    pins: [{ cue: 'Card' }, { folder: 'Bouts' }, { cue: 'Open' }],
  };
  await page.goto('/app#/home/productions');
  const door = page.getByTestId('import-pack-card').getByTestId('import-pack-file');
  // A pin naming a missing cue is refused by name, and nothing is installed.
  await door.setInputFiles({ name: 'bad.noacgpack.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...handover, pins: [{ cue: 'Bout 3' }] })) });
  await expect(page.getByTestId('import-pack-card').locator('.status-bad')).toContainText('A pin names the cue "Bout 3", and no cue is labelled that.');

  await door.setInputFiles({ name: 'handed-over.noacgpack.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(handover)) });
  await expect(page.getByTestId('production-page')).toContainText('Handed over');
  const list = page.getByTestId('cue-list');
  await expect(list.locator('.pd-folder')).toHaveCount(2);
  await expect(list.locator('.pd-folder').first()).toContainText('Show');
  const chips = page.getByTestId('pin-strip').getByTestId('pin-chip');
  await expect(chips).toHaveCount(3);
  expect(await chips.evaluateAll((els) => els.map((e) => `${e.getAttribute('data-kind')}:${e.querySelector('.pd-pin-name')?.textContent}`))).toEqual(['cue:Card', 'folder:Bouts', 'cue:Open']);

  const installed = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find((s) => s.name === 'Handed over')!;
    const name = new Map((show.folders ?? []).map((f) => [f.id, f.name]));
    return {
      folders: (show.folders ?? []).map((f) => ({ name: f.name, mode: f.mode, collapsed: 'collapsed' in f })),
      rows: (show.cues ?? []).map((c) => `${c.label}${c.folderId ? ` in ${name.get(c.folderId)}` : ''}`),
    };
  });
  // Each folder gathered where its first cue stood; the pack writes no collapse.
  expect(installed).toEqual({
    folders: [{ name: 'Bouts', mode: 'manual', collapsed: false }, { name: 'Show', mode: 'together', collapsed: false }],
    rows: ['Open in Show', 'Card in Show', 'Bout 1 in Bouts', 'Bout 2 in Bouts'],
  });

  // Exported from the export dialog and imported again, it keeps them (#3635).
  await settleDurableWrites(page);
  await page.getByTestId('production-home').click();
  await page.getByTestId('home-nav-productions').click();
  await page.getByTestId('export-production-row').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('prod-export-pack').click()]);
  const exportedText = readFileSync(await download.path(), 'utf8');
  const exported = JSON.parse(exportedText);
  await expect(page.getByTestId('prod-export-note')).toHaveText('✓ Saved the graphics pack.');
  await page.getByRole('button', { name: 'Close' }).click();
  expect([exported.folders, exported.pins]).toEqual([
    [{ name: 'Show', cues: ['Open', 'Card'], mode: 'together' }, { name: 'Bouts', cues: ['Bout 1', 'Bout 2'] }],
    [{ cue: 'Card' }, { folder: 'Bouts' }, { cue: 'Open' }],
  ]);
  await door.setInputFiles({ name: 'handed-over.noacgpack.json', mimeType: 'application/json', buffer: Buffer.from(exportedText) });
  await expect(page.getByTestId('production-page')).toContainText('Handed over');
  await expect(list.locator('.pd-folder')).toHaveCount(2);
  await expect(chips).toHaveCount(3);
  expect(await chips.evaluateAll((els) => els.map((e) => `${e.getAttribute('data-kind')}:${e.querySelector('.pd-pin-name')?.textContent}`))).toEqual(['cue:Card', 'folder:Bouts', 'cue:Open']);

  // Two cues sharing a label: the pack leaves out what names it, says so, and still imports.
  await page.evaluate(async () => {
    const { loadShows, updateShowCue, upsertShows } = await __noacgImport('/src/model/shows.ts');
    // Both copies, so whichever row the list shows first exports the same.
    for (const show of loadShows().filter((s) => s.name === 'Handed over')) updateShowCue(show.id, show.cues!.find((c) => c.label === 'Open')!.id, { label: 'Card' });
    // A table, which the file has no place for either (#5410).
    upsertShows(loadShows().filter((s) => s.name === 'Handed over').map((s) => ({ ...s, datasets: [{ id: 'tbl', name: 'Guests', kind: 'generic' as const, columns: [], rows: [] }] })));
  });
  await settleDurableWrites(page);
  await page.getByTestId('production-home').click();
  await page.getByTestId('home-nav-productions').click();
  await page.getByTestId('export-production-row').first().click();
  const [shared] = await Promise.all([page.waitForEvent('download'), page.getByTestId('prod-export-pack').click()]);
  await expect(page.getByTestId('prod-export-note')).toHaveText('✓ Saved the graphics pack. Left out: 1 table. For a copy with everything, use “Duplicate production” in its menu on Home. Also left out: folder “Show” (shared cue label), pin “Card” (shared cue label) and 1 more.');
  const sharedFile = JSON.parse(readFileSync(await shared.path(), 'utf8'));
  expect([sharedFile.folders, sharedFile.pins]).toEqual([[{ name: 'Bouts', cues: ['Bout 1', 'Bout 2'] }], [{ folder: 'Bouts' }]]);
});

test('a cue\'s duration installs as a timed cue, in the whole-show rundown and on a graphic\'s own cues', async ({ page }) => {
  const fight = JSON.parse(readFileSync(FIGHT_NIGHT, 'utf8'));
  const [slate, card] = fight.graphics;
  const forms = {
    Rundown: { graphics: [slate, card], cues: [{ graphic: slate.name, label: 'One', duration: 8 }, { graphic: card.name, label: 'Two' }, { graphic: slate.name, label: 'Three', duration: 90 }] },
    // The first takes over the seeded cue, the rest are added after it.
    Own: { graphics: [{ ...slate, cues: [{ label: 'One', duration: 8 }, { label: 'Two' }, { label: 'Three', duration: 90 }] }] },
  };
  for (const [name, form] of Object.entries(forms)) {
    await page.goto('/app#/home/productions');
    const file = { format: 'noacg-pack', version: 1, name, description: '', ...form };
    await page.getByTestId('import-pack-card').getByTestId('import-pack-file').setInputFiles({ name: `${name}.noacgpack.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
    await expect(page.getByTestId('production-page')).toContainText(name);
    const rows = page.getByTestId('cue-list').locator('.pd-cue');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0).getByTestId('cue-auto')).toHaveText('0:08 → Out');
    await expect(rows.nth(1).getByTestId('cue-auto')).toHaveCount(0);
    await expect(rows.nth(2).getByTestId('cue-auto')).toHaveText('1:30 → Out');
    await settleDurableWrites(page);
  }
});

test('a cue\'s ending, folder delay, shortcut and typed data install, and the production exports them again unchanged', async ({ page }) => {
  const fight = JSON.parse(readFileSync(FIGHT_NIGHT, 'utf8'));
  const [slate, card] = fight.graphics;
  await page.goto('/app#/home/productions');
  const manifest = { id: 'card', name: 'Card', main: 'card.mjs', supportsRealTime: true, supportsNonRealTime: false, schema: { type: 'object', properties: { score: { type: 'number' } } } };
  card.ograf = { v: 1, manifest };
  const made = await page.evaluate(async (m) => {
    const T = await __noacgImport('/src/model/ografTyped.ts');
    return { standard: T.OGRAF_STANDARD.commit as string, schema: T.describeOgraf(m).schema as string };
  }, manifest);
  const typed = { v: 1, kind: 'values', ...made, values: { score: 3 } };
  const cues = [
    { graphic: slate.name, label: 'One', ends: { after: 8, then: 'next' } },
    { graphic: card.name, label: 'Two', ends: { after: 90, then: 'out-next' }, delayMs: 300 },
    { graphic: slate.name, label: 'Three', duration: 5, hotkey: 'v' },
    { graphic: card.name, label: 'Four', typed, typedArgs: { v: 1, actions: { reveal: { schema: 'def', args: { fast: true } } } } },
  ];
  const file = { format: 'noacg-pack', version: 1, name: 'Endings', description: '', graphics: [slate, card], cues };
  await page.getByTestId('import-pack-card').getByTestId('import-pack-file').setInputFiles({ name: 'endings.noacgpack.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  const rows = page.getByTestId('cue-list').locator('.pd-cue');
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0).getByTestId('cue-auto')).toHaveText('0:08 → Next cue');
  await expect(rows.nth(1).getByTestId('cue-auto')).toHaveText('1:30 → Out + next');
  await expect(rows.nth(2).getByTestId('cue-auto')).toHaveText('0:05 → Out');
  const again = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const { buildPack } = await __noacgImport('/src/packs/graphicsPack.ts');
    const pack = JSON.parse(JSON.stringify(await buildPack(loadShows().find((s) => s.name === 'Endings')!)));
    return pack.cues.map(({ values: _values, ...cue }: Record<string, unknown>) => cue);
  });
  expect(again).toEqual(cues);
});

test('a broken or too-new pack is refused with a readable message', async ({ page }) => {
  await page.goto('/app#/home/productions');
  const card = page.getByTestId('import-pack-card');
  await expect(card).toBeVisible();

  // Not JSON at all.
  await card.getByTestId('import-pack-file').setInputFiles({
    name: 'not-a-pack.noacgpack.json',
    mimeType: 'application/json',
    buffer: Buffer.from('hello'),
  });
  await expect(card.locator('.status-bad')).toContainText('not readable JSON');

  // A pack from a NEWER format version refuses honestly instead of guessing (rule 6).
  await card.getByTestId('import-pack-file').setInputFiles({
    name: 'future.noacgpack.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ format: 'noacg-pack', version: 99, name: 'X', graphics: [] })),
  });
  await expect(card.locator('.status-bad')).toContainText('newer version of NoaCG Studio');

  // A v3 file's production data is judged before anything installs (E7.2a): each case refused
  // with its reason, by the same parser the door uses.
  const shipped = JSON.parse(readFileSync(ELECTION, 'utf8'));
  const variants: [string, unknown][] = [
    ['needs a version 3 pack', { ...shipped, version: 1 }],
    ['not a graphic in this pack', { ...shipped, bindings: { ...shipped.bindings, Nowhere: { f0: 'x' } } }],
    ['not a graphic in this pack', { ...shipped, collections: [{ ...shipped.collections[0], graphic: 'Nowhere' }] }],
    ['share an id', { ...shipped, collections: [shipped.collections[0], shipped.collections[0]] }],
    ['newer version of NoaCG Studio', { ...shipped, collections: [{ ...shipped.collections[0], v: 2 }] }],
    ['district and its candidate number', { ...shipped, collections: [{ ...shipped.collections[0], key: ['candidate'] }], cues: shipped.cues.map((c: { selection?: { key: unknown[] } }) => (c.selection ? { ...c, selection: { ...c.selection, key: [101] } } : c)) }],
    ['bound to a shared value', { ...shipped, bindings: { ...shipped.bindings, 'Candidate card': { f0: 'external.election.x' } } }],
    ['does not have', { ...shipped, collections: undefined }],
  ];
  const refusals = await page.evaluate(async (texts) => {
    const { parsePack } = await __noacgImport('/src/packs/graphicsPack.ts');
    return texts.map((t) => parsePack(t).error);
  }, variants.map(([, v]) => JSON.stringify(v)));
  variants.forEach(([reason], i) => expect(refusals[i], reason).toContain(reason));

  // A step that fails after the production exists takes it back out: a graphic that still reads
  // a Sheet in its own code takes no binding, so this install fails at its bindings.
  const before = await page.evaluate(async () => (await __noacgImport('/src/model/shows.ts')).loadShows().length);
  const readsOwn = { ...shipped, graphics: shipped.graphics.map((g: { name: string; js: string }) => (g.name === 'Count bug' ? { ...g, js: `${g.js}\n/* == LIVE DATA (published CSV → update) — edit or delete this whole block == */\n` } : g)) };
  await card.getByTestId('import-pack-file').setInputFiles({ name: 'reads-own.noacgpack.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(readsOwn)) });
  await expect(card.locator('.status-bad')).toContainText('data connections could not all be made');
  expect(await page.evaluate(async () => (await __noacgImport('/src/model/shows.ts')).loadShows().length)).toBe(before);
  // And a pack carrying production data never installs over an existing production.
  const over = await page.evaluate(async (text) => {
    const P = await __noacgImport('/src/packs/graphicsPack.ts');
    const S = await __noacgImport('/src/model/shows.ts');
    const { show } = S.createShowNamedChecked('Already here');
    return P.installPack(P.parsePack(text).pack!, { kind: 'existing', id: show.id }).then(() => null, (e: Error) => e.message);
  }, JSON.stringify(shipped));
  expect(over).toMatch(/installs as a new production/);
});

// THE ELECTION REHEARSAL PACKAGE (docs/work-specs/playout-election-package/spec.md, E7.2a, AC-1):
// the shipped pack installs four graphics already connected (bindings, the candidate collection
// recipe, three candidate cues and the first synthetic count), so preview and Take need no binding
// by hand; the cue editor's Live candidate menu is the selection writer; and the production
// exports and imports again with its fonts, its picture, its labels and its data.
const ELECTION = fileURLToPath(new URL('../public/packs/election-rehearsal.noacgpack.json', import.meta.url));
const program = (page: import('@playwright/test').Page, title: string) => page.frameLocator(`[data-testid="program-stage"] iframe[title="${title}"]`);
const previewFrame = (page: import('@playwright/test').Page) => page.frameLocator('[data-testid="production-preview"] iframe[title="Cue preview"]');
const cueRow = (page: import('@playwright/test').Page, label: string) => page.getByTestId('cue-list').locator('.pd-cue').filter({ hasText: label }).first();
async function takeCue(page: import('@playwright/test').Page, label: string) {
  await cueRow(page, label).locator('.pd-cue-label').click();
  await expect(page.getByTestId('verb-take')).toBeEnabled();
  await page.getByTestId('verb-take').click();
}
async function installElection(page: import('@playwright/test').Page) {
  await page.goto('/app#/home/productions');
  await page.getByTestId('import-pack-card').getByTestId('import-pack-file').setInputFiles(ELECTION);
  await expect(page.getByTestId('production-page')).toBeVisible();
  await expect(page.getByTestId('cue-list').locator('.pd-cue')).toHaveCount(6);
}
const stored = (page: import('@playwright/test').Page, name: string) =>
  page.evaluate(async (n) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return loadShows().filter((s) => s.name === n).map((s) => JSON.parse(JSON.stringify(s)));
  }, name);

test('the election package installs connected: preview and Take all four, and the Live candidate menu writes the cue', async ({ page }) => {
  test.setTimeout(120_000);
  await installElection(page);
  const [show] = await stored(page, 'Election night rehearsal');
  expect(show.graphics.map((g: { name: string; layer: number }) => [g.name, g.layer])).toEqual([['Party totals', 10], ['Candidate card', 20], ['Count bug', 30], ['Ticker', 40]]);
  expect(show.collections).toHaveLength(1);
  expect(show.cues.map((c: { selection?: unknown }) => c.selection ?? null)).toEqual([
    null, null,
    { v: 1, recipe: 'candidates', key: ['02', 101] },
    { v: 1, recipe: 'candidates', key: ['01', 101] },
    { v: 1, recipe: 'candidates', key: ['02', 103] },
    null,
  ]);
  expect(Object.keys(show.bindings['Party totals'])).toHaveLength(22);
  expect(show.sources).toBeUndefined();

  // Every graphic previews and takes with the starter count, nothing bound by hand.
  await cueRow(page, 'Party totals').locator('.pd-cue-label').click();
  await expect(previewFrame(page).locator('#f7')).toHaveText('22.3%');
  await takeCue(page, 'Party totals');
  await expect(program(page, 'Party totals').locator('#f7')).toHaveText('22.3%');
  await expect(program(page, 'Party totals').locator('#f8')).toHaveText('225,000');
  await expect(program(page, 'Party totals').locator('#f54')).toHaveText('Synthetic rehearsal results, not a real count');
  await takeCue(page, 'Count status');
  await expect(program(page, 'Count bug').locator('#f2')).toHaveText('60 of 100 areas counted');
  await takeCue(page, 'Headlines');
  await expect(program(page, 'Ticker').locator('.tk-crawl')).toContainText('Counts shown here are synthetic rehearsal data');

  // Two people with one number in two districts: each cue shows its own.
  await cueRow(page, 'Leo Example').locator('.pd-cue-label').click();
  await expect(previewFrame(page).locator('#f0')).toHaveText('Leo Example');
  await takeCue(page, 'Aino Example');
  const card = program(page, 'Candidate card');
  await expect(card.locator('#f0')).toHaveText('Aino Example');
  await expect(card.locator('#f1')).toHaveText('National Coalition · Uusimaa');
  await expect(card.locator('#f2')).toHaveText('3,500');
  await expect(page.getByTestId('cue-candidate-f0').locator('input')).toHaveValue('Aino Example');
  // Aired alone, the card still says its numbers are synthetic (#1726).
  await expect(card.locator('#f7')).toHaveText('Synthetic rehearsal data');

  // THE WRITER: the aired cue now picks Sara. The record changes at once; the picture keeps Aino
  // until Update, which then changes every field of the card together.
  const pick = page.getByTestId('cue-candidate-pick');
  await expect(pick).toHaveValue(JSON.stringify(['candidates', ['02', 101]]));
  await pick.selectOption(JSON.stringify(['candidates', ['02', 103]]));
  await expect.poll(async () => (await stored(page, 'Election night rehearsal'))[0].cues[2].selection).toEqual({ v: 1, recipe: 'candidates', key: ['02', 103] });
  await expect(page.getByTestId('cue-candidate-unsent')).toBeVisible();
  // The rundown names the person the cue now airs, not the one it named before (#1726).
  const picked = page.getByTestId('cue-list').locator('.pd-cue').nth(2).locator('.pd-cue-label strong');
  await expect(picked).toHaveText('Sara Example · 02 103');
  await expect(card.locator('#f0')).toHaveText('Aino Example');
  await page.getByTestId('verb-update').click();
  await expect(card.locator('#f0')).toHaveText('Sara Example');
  await expect(card.locator('#f1')).toHaveText('Greens · Uusimaa');
  await expect(card.locator('#f2')).toHaveText('2,100');
  await expect(page.getByTestId('cue-candidate-unsent')).toHaveCount(0);
  await expect.poll(async () => (await stored(page, 'Election night rehearsal'))[0].cues[2].label).toBe('Sara Example · 02 103');
  // The cue keeps its own name while the pick has renamed it (#3613).
  expect((await stored(page, 'Election night rehearsal'))[0].cues[2].ownLabel?.label).toBe('Aino Example, Uusimaa 101');

  // FIXED VALUES detaches the cue with what the candidate showed; picking again reconnects it.
  await pick.selectOption('');
  await expect.poll(async () => {
    const cue = (await stored(page, 'Election night rehearsal'))[0].cues[2];
    return [cue.selection ?? null, cue.values.f0, cue.values.f2];
  }).toEqual([null, 'Sara Example', '2,100']);
  await expect(page.getByTestId('cue-field-f0')).toBeEditable();
  await pick.selectOption(JSON.stringify(['candidates', ['02', 101]]));
  await expect.poll(async () => (await stored(page, 'Election night rehearsal'))[0].cues[2].selection).toEqual({ v: 1, recipe: 'candidates', key: ['02', 101] });
  await expect(page.getByTestId('cue-candidate-f0').locator('input')).toHaveValue('Aino Example');
  // Fixed values kept Sara's label; picking the cue's own person back gives it its own name (#3613).
  await expect(picked).toHaveText('Aino Example, Uusimaa 101');

  // A record the reader refuses is never written, and the list the page is handed is untouched.
  const refused = await page.evaluate(async () => {
    const S = await __noacgImport('/src/model/shows.ts');
    const { selectionCheck } = await __noacgImport('/src/control/sourceMapping.ts');
    const show = S.loadShows().find((s) => s.name === 'Election night rehearsal')!;
    const cue = show.cues![2];
    const r = S.setCueSelection(show.id, cue.id, { v: 1, recipe: 'nowhere', key: ['02', 101] }, selectionCheck);
    return { error: r.error, handed: r.shows.find((s) => s.id === show.id)!.cues![2].selection, stored: S.loadShows().find((s) => s.id === show.id)!.cues![2].selection };
  });
  expect(refused.error).toMatch(/does not have/);
  expect([refused.handed, refused.stored]).toEqual([{ v: 1, recipe: 'candidates', key: ['02', 101] }, { v: 1, recipe: 'candidates', key: ['02', 101] }]);
});

test('the election production exports and imports again with its fonts, picture, labels, picks and data', async ({ page }) => {
  test.setTimeout(120_000);
  await installElection(page);
  await settleDurableWrites(page);
  await page.getByTestId('production-home').click();
  await page.getByTestId('home-nav-productions').click();
  await page.getByTestId('export-production-row').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('prod-export-pack').click()]);
  const text = readFileSync(await download.path(), 'utf8');
  const pack = JSON.parse(text);
  const shipped = JSON.parse(readFileSync(ELECTION, 'utf8'));
  expect(pack.version).toBe(3);
  // Assets ride along byte for byte: each graphic's font, and the card's portrait silhouette.
  expect(pack.graphics.map((g: { assets: { path: string; data: string }[] }) => g.assets)).toEqual(shipped.graphics.map((g: { assets: unknown }) => g.assets));
  expect(pack.graphics[1].assets.map((a: { path: string }) => a.path)).toEqual(['fonts/manrope.woff2', 'images/portrait.svg']);
  expect(pack.graphics.map((g: { html: string }) => g.html)).toEqual(shipped.graphics.map((g: { html: string }) => g.html));
  expect([pack.data, pack.bindings, pack.collections]).toEqual([shipped.data, shipped.bindings, shipped.collections]);
  expect(pack.cues.map((c: { label: string; selection?: unknown }) => [c.label, c.selection ?? null])).toEqual(shipped.cues.map((c: { label: string; selection?: unknown }) => [c.label, c.selection ?? null]));
  // No source, address, key or credential travels: the rebind is explicit.
  expect(pack.sources).toBeUndefined();
  expect(text).not.toMatch(/data_key|dataKey|bearer|password|token/i);
  await page.getByRole('button', { name: 'Close' }).click();

  await page.getByTestId('import-pack-card').getByTestId('import-pack-file').setInputFiles({ name: 'again.noacgpack.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  await expect(page.getByTestId('production-page')).toBeVisible();
  const [first, again] = await stored(page, 'Election night rehearsal');
  expect(again).toBeTruthy();
  const shape = (s: { graphics: { name: string; layer: number; template: { assets: unknown; fields: unknown } }[]; cues: { label: string; values: unknown; selection?: unknown }[]; data: unknown; bindings: unknown; collections: unknown }) => ({
    graphics: s.graphics.map((g) => [g.name, g.layer, g.template.assets, g.template.fields]),
    cues: s.cues.map((c) => [c.label, c.values, c.selection ?? null]),
    data: s.data,
    bindings: s.bindings,
    collections: s.collections,
  });
  expect(shape(again)).toEqual(shape(first));

  // A production whose card was removed still exports a file that imports: the recipe and the
  // bindings of a graphic no longer in the pool stay behind.
  const reduced = await page.evaluate(async (id) => {
    const S = await __noacgImport('/src/model/shows.ts');
    const P = await __noacgImport('/src/packs/graphicsPack.ts');
    const show = S.loadShows().find((s) => s.id === id)!;
    S.removeShowGraphicChecked(id, show.graphics.find((g) => g.name === 'Candidate card')!.id);
    const pack = await P.buildPack(S.loadShows().find((s) => s.id === id)!);
    return { collections: pack.collections ?? null, error: P.parsePack(JSON.stringify(pack)).error };
  }, first.id);
  expect(reduced).toEqual({ collections: null, error: null });
  await takeCue(page, 'Aino Example');
  await expect(program(page, 'Candidate card').locator('#f2')).toHaveText('3,500');
});

// The four election graphics on a bare page, through their SPX entry points: a Take that
// interrupts an Out ends visible and moving, and headlines given to an empty ticker on air start
// its crawl.
/** A graphic's SPX entry points, as a bare page calls them. */
type Spx = { update(data: string): void; play(): void; stop(): void };
test('the election graphics: a quick re-take ends on air, and an empty ticker starts when headlines arrive', async ({ page }) => {
  const shipped = JSON.parse(readFileSync(ELECTION, 'utf8'));
  const gsap = readFileSync(fileURLToPath(new URL('../src/assets/gsap.min.js', import.meta.url)), 'utf8');
  for (const g of shipped.graphics as { name: string; html: string; css: string; js: string }[]) {
    await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>${g.css}</style><script>${gsap}</script></head><body>${g.html}<script>${g.js}</script></body></html>`);
    const root = page.locator('[id$="-root"]').first();
    if (g.name === 'Ticker') {
      await page.evaluate(() => { (window as unknown as Spx).update(JSON.stringify({ f0: '' })); (window as unknown as Spx).play(); });
      await page.waitForTimeout(700);
      await page.evaluate(() => (window as unknown as Spx).update(JSON.stringify({ f0: 'First headline\nSecond headline' })));
      await expect(page.locator('.tk-crawl')).toContainText('First headline');
      const at = () => page.locator('.tk-crawl').evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).m41);
      const x = await at();
      await expect.poll(at, { message: 'the crawl moves' }).toBeLessThan(x - 20);
    } else {
      await page.evaluate(() => (window as unknown as Spx).play());
      await page.waitForTimeout(700);
    }
    await page.evaluate(() => { (window as unknown as Spx).stop(); setTimeout(() => (window as unknown as Spx).play(), 100); });
    await page.waitForTimeout(1600);
    await expect(root, `${g.name} is on air after a Take during its Out`).toHaveCSS('opacity', '1');
    await expect(root).toHaveCSS('visibility', 'visible');
  }
});

// E7.2b: the replay source registered on the installed package (the runbook's file,
// docs/work-specs/playout-election-package/replay-source.json) stays while only the candidates'
// collection reads it: a source no field binds is otherwise pruned by any Connect write.
test('the replay source stays registered while only the candidate collection reads it', async ({ page }) => {
  await installElection(page);
  const source = JSON.parse(readFileSync(fileURLToPath(new URL('../docs/work-specs/playout-election-package/replay-source.json', import.meta.url)), 'utf8'));
  const after = await page.evaluate(async (source) => {
    const S = await __noacgImport('/src/model/shows.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const show = S.loadShows().find((s) => s.name === 'Election night rehearsal')!;
    // No field follows the source any more: only the recipe of the candidate card reads it.
    for (const [graphic, fields] of Object.entries(show.bindings ?? {})) for (const fieldId of Object.keys(fields)) S.setFieldBinding(show.id, graphic, fieldId, null);
    const error = S.connectConnectorSource(show.id, source, [], null).error;
    await commitDurableWrites();
    const saved = S.loadShows().find((s) => s.id === show.id)!;
    return { error, bindings: saved.bindings ?? {}, sources: (saved.sources ?? []).map((s) => s.id) };
  }, source);
  expect(after.error).toBeNull();
  expect(Object.values(after.bindings).flatMap((f) => Object.keys(f))).toEqual([]);
  expect(after.sources).toEqual(['election']);
});

test('the Basics countdown keeps its box still while it counts, and gives the room back when its words or place change', async ({ page }) => {
  await page.clock.install();
  await page.goto('/app#/home');
  const html = await page.evaluate(async () => {
    const { parsePack } = await __noacgImport('/src/packs/graphicsPack.ts');
    const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
    const { pack } = parsePack(await (await fetch('/packs/basics/countdown.noacgpack.json')).text());
    return composeDocument(pack!.graphics[0].template) as string;
  });
  const width = () => page.locator('.countdown-low').evaluate((el) => Math.round((el as HTMLElement).offsetWidth));
  const update = (data: Record<string, string>) => page.evaluate((d) => (window as unknown as { update: (d: string) => void }).update(JSON.stringify(d)), data);
  const take = async (data: Record<string, string>) => {
    await page.setContent(html);
    await update(data);
    await page.evaluate(() => (window as unknown as { play: () => void }).play());
    await page.clock.runFor(1500);
  };
  await take({ f1: '5', f3: '', f4: 'Top right' });
  const corner = await width();
  await take({ f1: '10', f3: '', f4: 'Top right' });
  const ten = await width();
  await page.clock.runFor(5000);
  await expect(page.locator('.countdown-clock')).toHaveText(/^9:/);
  expect(await width(), '10:00 to 9:59 moves nothing').toBe(ten);
  await take({ f1: '5', f3: '', f4: 'Middle' });
  expect(await width()).toBeGreaterThan(corner * 2);
  await update({ f4: 'Top right' });
  expect(await width(), 'from the middle to the corner').toBe(corner);
  await take({ f1: '1', f3: 'Now we are on air, welcome everybody', f4: 'Top right' });
  await page.clock.runFor(61_000);
  expect(await width(), 'the words at zero').toBeGreaterThan(corner * 2);
  await page.evaluate(() => (window as unknown as { addClockMinute: () => void }).addClockMinute());
  await page.clock.runFor(1100);
  expect(await width(), 'a minute more after zero').toBe(corner);
});
