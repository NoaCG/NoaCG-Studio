// covers: src/components/home/MakeSheet.tsx, src/control/{makeSheet,kitSheets,liveBook,bookFile,fileHandles}.ts
// covers: src/templates/**
import { expect, test, type Page } from '@playwright/test';
import { parseXlsx } from '../src/control/fileSource';
import { typeAndSave } from '../scripts/lib/sheetProgram.mjs';
import { awaitDurableReady, settleDurableWrites } from './_durable';
import { armStorageFailure, fillStorage, freeStorage } from './_storage';
import { openWorkspace } from './_workspace';

// "Make my sheet": a kit's production saves the kit's workbook once and every graphic follows it. The
// browser's save window cannot be driven, so a file of its private folder stands in for the picked one: the
// same kind of handle, emptied when it is picked, as the window does.

async function kit(page: Page, id: string) {
  await page.goto('/app');
  await awaitDurableReady(page);
  const show = await page.evaluate(async (id) => {
    const { parsePack, installPack } = await __noacgImport('/src/packs/graphicsPack.ts');
    const { pack } = parsePack(await (await fetch(`/packs/${id}.noacgpack.json`)).text());
    return (await installPack(pack!)).id;
  }, id);
  await settleDurableWrites(page);
  await page.goto(`/app#/production/${show}`);
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });
  return show;
}

/** The save window. `name` is what the operator types, else the name offered. `then` is what goes wrong. */
async function saveWindow(page: Page, name: string | null = null, then: 'cancel' | 'cut' | 'full' | null = null) {
  await page.evaluate(({ name, then }) => {
    (window as unknown as Record<string, unknown>).showSaveFilePicker = async ({ suggestedName }: { suggestedName: string }) => {
      if (then === 'cancel') throw new DOMException('cancelled', 'AbortError');
      const folder = await navigator.storage.getDirectory();
      const handle = await folder.getFileHandle(name ?? suggestedName, { create: true });
      await (await handle.createWritable()).close();
      if (then) {
        const real = handle.createWritable.bind(handle);
        handle.createWritable = async () => {
          const to = await real();
          return { write: async (data: Uint8Array<ArrayBuffer>) => (then === 'cut' ? to.write(data.slice(0, 900)) : Promise.reject(new DOMException('full', 'QuotaExceededError'))), close: () => to.close(), abort: () => to.abort() } as unknown as FileSystemWritableFileStream;
        };
      }
      return handle;
    };
  }, { name, then });
}

/** Write a file as Excel would: the kit's empty workbook, or any text. */
const writeFile = (page: Page, name: string, from: string) => page.evaluate(async ({ name, from }) => {
  const to = await (await (await navigator.storage.getDirectory()).getFileHandle(name, { create: true })).createWritable();
  await to.write(from.startsWith('/') ? await (await fetch(from)).arrayBuffer() : from);
  await to.close();
}, { name, from });
const fileText = (page: Page, name: string) => page.evaluate(async (name) => (await (await (await navigator.storage.getDirectory()).getFileHandle(name)).getFile()).text(), name);

/** Change a word in the stored productions themselves, past what this page holds. */
const storeTeam = (page: Page, from: string, to: string) => page.evaluate(([from, to]) => new Promise<void>((resolve, reject) => {
  const open = indexedDB.open('noacg-studio');
  open.onsuccess = () => {
    const tx = open.result.transaction('kv', 'readwrite');
    let found = false;
    tx.objectStore('kv').openCursor().onsuccess = (e) => {
      const at = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
      if (!at) return;
      if (typeof at.value === 'string' && String(at.key).includes('spx-gfx-shows') && at.value.includes(from)) {
        found = true;
        at.update(at.value.replaceAll(from, to));
      }
      at.continue();
    };
    tx.oncomplete = () => (open.result.close(), found ? resolve() : reject(new Error('no such word')));
  };
}), [from, to]);

/** The connected fields of a production, by its graphics. */
const connected = (page: Page, show: string) => page.evaluate(async (id) => {
  const { loadShows } = await __noacgImport('/src/model/shows.ts');
  const s = loadShows().find((o) => o.id === id)!;
  return { graphics: Object.keys(s.bindings ?? {}).length, fields: Object.values(s.bindings ?? {}).flatMap((f) => Object.keys(f)).length, sources: (s.sources ?? []).length };
}, show);
const NOTHING = { graphics: 0, fields: 0, sources: 0 };

test('one press saves the kit’s workbook and every graphic follows it, also after a reload', async ({ page }) => {
  const show = await kit(page, 'home-ice');
  const data = await openWorkspace(page, 'data');
  await saveWindow(data);
  await data.getByTestId('make-sheet-open').click();
  const plan = data.getByTestId('make-sheet-plan');
  await expect(plan).toContainText('Fills 12 graphics');
  await expect(plan).toContainText('They go on showing what they show now.');
  await expect(data.getByTestId('make-sheet-save')).toHaveText('Save the file…');
  await data.getByTestId('make-sheet-save').click();
  await expect(data.getByTestId('make-sheet-note')).toContainText('Home Ice.xlsx now fills 12 graphics.');
  await expect(data.getByTestId('make-sheet')).toHaveCount(0);
  await expect(data.getByTestId('data-source-state')).toHaveText('✓ Works');
  // Every field but those the buttons move (eight in each of the two clocks) and which team a celebration is for.
  expect(await connected(data, show)).toEqual({ graphics: 12, fields: 76, sources: 1 });
  await settleDurableWrites(data);

  // The buttons keep the score, and what is saved in the file reaches the graphics.
  await page.getByTestId('select-cue').filter({ has: page.getByText('Score and clock', { exact: true }) }).click();
  await page.getByTestId('verb-take').click();
  const air = page.frameLocator('[data-testid="program-stage"] iframe[title="Score and clock"]');
  await page.getByRole('button', { name: 'Goal TIM' }).click();
  await expect(air.locator('#much2')).toHaveText('1');
  await page.getByTestId('select-cue').filter({ hasText: 'League table' }).click();
  const preview = page.frameLocator('iframe[title="Cue preview"]');
  await expect(preview.locator('.team').first()).toContainText('Timber Falls');
  await data.reload();
  await writeFile(data, 'Home Ice.xlsx', '/packs/home-ice/home-ice-sheet-empty.xlsx');
  await expect(preview.locator('.team').filter({ hasText: 'Timber Falls' })).toHaveCount(0, { timeout: 20_000 });
  await expect(air.locator('#much2')).toHaveText('1');
});

test('nothing is connected, and no old file lost, when anything is not right', async ({ page }) => {
  await armStorageFailure(page.context());
  // Another production here reads a file, which stands in the way below.
  const other = await kit(page, 'duel-cup');
  let data = await openWorkspace(page, 'data');
  await saveWindow(data, 'Cup.xlsx');
  await data.getByTestId('make-sheet-open').click();
  await expect(data.getByTestId('make-sheet-plan')).toContainText('of them to nothing');
  await data.getByTestId('make-sheet-save').click();
  await expect(data.getByTestId('make-sheet-note')).toContainText('Cup.xlsx now fills 6 graphics.');
  await settleDurableWrites(data);
  await data.close();
  await writeFile(page, 'Cup.xlsx', 'typed by hand');

  const show = await kit(page, 'home-ice');
  await page.reload();
  await page.getByTestId('select-cue').filter({ has: page.getByText('Goal', { exact: true }) }).click();
  await page.getByTestId('verb-take').click();
  data = await openWorkspace(page, 'data');
  const [save, note, plan] = ['save', 'note', 'plan'].map((part) => data.getByTestId(`make-sheet-${part}`));

  // The download fails before any file is picked.
  await data.route('**/home-ice-sheet-example.xlsx', (r) => r.abort());
  await data.getByTestId('make-sheet-open').click();
  await expect(note).toContainText('could not be downloaded');
  await data.unroute('**/home-ice-sheet-example.xlsx');
  await data.getByTestId('make-sheet-open').click();

  await expect(plan).toContainText('On air now: Goal. Take it out first.');
  await expect(save).toBeDisabled();
  await page.getByTestId('verb-out').click();
  await expect(save).toBeEnabled();

  await saveWindow(data, null, 'cancel');
  await save.click();
  await expect(note).toHaveText('Nothing was saved or connected.');
  await expect(save).toBeEnabled();
  await saveWindow(data, null, 'full');
  await save.click();
  await expect(note).toContainText('could not be saved');
  await saveWindow(data, null, 'cut');
  await save.click();
  await expect(note).toContainText('Nothing is connected.');
  await saveWindow(data, 'Cup.xlsx');
  await save.click();
  await expect(note).toHaveText('Cup.xlsx is linked to NoaCG already. Choose another name.');
  expect(await fileText(data, 'Cup.xlsx')).toBe('typed by hand');
  await saveWindow(data, 'game.csv');
  await save.click();
  await expect(note).toContainText('ends in .xlsx');
  expect(await connected(data, show)).toEqual(NOTHING);

  // A graphic taken on air while the save window is open.
  let taken = () => {};
  await data.exposeFunction('windowOpen', () => taken());
  await data.evaluate(() => {
    (window as unknown as Record<string, unknown>).showSaveFilePicker = async () => {
      await (window as unknown as { windowOpen: () => Promise<void> }).windowOpen();
      await new Promise((resolve) => setTimeout(resolve, 3_000));
      return (await navigator.storage.getDirectory()).getFileHandle('Late.xlsx', { create: true });
    };
  });
  taken = () => void page.getByTestId('verb-take').click();
  await save.click();
  await expect(note).toHaveText('Late.xlsx is saved but not connected: a graphic it fills has gone on air.');
  await expect(save).toBeDisabled();
  await page.getByTestId('verb-out').click();
  await expect(save).toHaveText('Connect the file you saved…');
  expect(await connected(data, show)).toEqual(NOTHING);
  await data.getByTestId('make-sheet-cancel').click();
  await data.getByTestId('make-sheet-open').click();

  // A value typed in another tab while the save window is open: saved, not connected, and shown anew.
  await data.evaluate(async (id) => {
    const picker = (window as unknown as Record<string, () => Promise<unknown>>);
    const shows = await __noacgImport('/src/model/shows.ts');
    picker.showSaveFilePicker = async () => {
      const s = shows.loadShows().find((o) => o.id === id)!;
      const goal = s.graphics.find((g) => g.name === 'Opening')!;
      const team = goal.template.fields.find((f) => f.title === 'Team 1')!.field;
      const cue = s.cues!.find((c) => c.sourceId === goal.id)!;
      shows.updateShowCue(id, cue.id, { values: { ...cue.values, [team]: 'Harbour' } });
      return (await navigator.storage.getDirectory()).getFileHandle('Game.xlsx', { create: true });
    };
  }, show);
  await save.click();
  await expect(note).toContainText('Game.xlsx is saved but not connected');
  await expect(plan).toContainText('1 value would change to the file’s, in Opening or break.');
  expect(await connected(data, show)).toEqual(NOTHING);
  await expect(save).toHaveText('Connect the file you saved and change 1 value');

  // Another tab's edit that is stored but has not reached this page, and then a store that is full.
  await storeTeam(data, '"Harbour"', '"Seaside"');
  await save.click();
  await expect(note).toContainText('Game.xlsx is saved but not connected');
  expect(await connected(data, show)).toEqual(NOTHING);
  await expect(save).toBeEnabled();
  await fillStorage(data);
  await save.click();
  await expect(save).toBeEnabled();
  await expect(note).toContainText('Game.xlsx is saved but not connected');
  expect(await connected(data, show)).toEqual(NOTHING);
  await freeStorage(data);

  // The file is emptied meanwhile: its own values count, on a second look.
  await writeFile(data, 'Game.xlsx', '/packs/home-ice/home-ice-sheet-empty.xlsx');
  await save.click();
  await expect(note).toContainText('Game.xlsx has changed.');
  await expect(plan).toContainText('of them to nothing');
  expect(await connected(data, show)).toEqual(NOTHING);
  await writeFile(data, 'Game.xlsx', '/packs/home-ice/home-ice-sheet-example.xlsx');
  await save.click();
  await expect(note).toContainText('Game.xlsx has changed.');
  await save.click();
  await expect(note).toContainText('Game.xlsx now fills 12 graphics.');
  expect((await connected(data, show)).graphics).toBe(12);
  expect((await connected(data, other)).graphics).toBe(6);
});

/** A production of our own graphics: a guest strap with two cues, and three with one. */
async function ownShow(page: Page) {
  await page.goto('/app');
  await awaitDurableReady(page);
  const show = await page.evaluate(async () => {
    const m = await __noacgImport('/src/model/shows.ts');
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const made = m.createShowNamedChecked('Evening').show!;
    for (const name of ['Guest', 'Host', 'Topic', 'Late']) m.addGraphicToShow(made.id, { ...variantsFor('lower-third')[0].create({}), name });
    const now = m.loadShows().find((s) => s.id === made.id)!;
    const field = (title: string) => now.graphics[0].template.fields.find((f) => f.title === title)!.field;
    for (const g of now.graphics) {
      const cue = now.cues!.find((c) => c.sourceId === g.id)!;
      m.updateShowCue(made.id, cue.id, { label: g.name, values: { [field('Name')]: `${g.name} one`, [field('Title')]: 'First' } });
      if (g.name === 'Guest') m.addShowCue(made.id, g.id, { label: 'Second guest', values: { [field('Name')]: 'Ben', [field('Title')]: 'Baker' } });
    }
    return made.id;
  });
  await settleDurableWrites(page);
  await page.goto(`/app#/production/${show}`);
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });
  return show;
}
/** Type in a file of the browser's private folder, as in Excel. */
async function typeInFile(page: Page, name: string, typed: Record<string, string>) {
  const bytes = await page.evaluate(async (name) => [...new Uint8Array(await (await (await (await navigator.storage.getDirectory()).getFileHandle(name)).getFile()).arrayBuffer())], name);
  const saved = [...await typeAndSave(new Uint8Array(bytes), typed)];
  await page.evaluate(async ({ name, saved }) => {
    const to = await (await (await navigator.storage.getDirectory()).getFileHandle(name)).createWritable();
    await to.write(new Uint8Array(saved));
    await to.close();
  }, { name, saved });
}

test('any other production gets a file made from its graphics, with a tick for each, and what is typed goes on air', async ({ page }) => {
  const show = await ownShow(page);
  await page.getByTestId('select-cue').filter({ hasText: 'Host' }).click();
  await page.getByTestId('verb-take').click();
  const data = await openWorkspace(page, 'data');
  const [save, note, plan] = ['save', 'note', 'plan'].map((part) => data.getByTestId(`make-sheet-${part}`));
  const tick = (name: string) => plan.getByRole('checkbox', { name, exact: true });
  await saveWindow(data);
  await data.getByTestId('make-sheet-open').click();
  await expect(plan.getByRole('checkbox')).toHaveCount(3);
  await expect(plan).toContainText('They go on showing what they show now.');
  await expect(plan).toContainText('Guest (its cues have words of their own)');
  await expect(plan).toContainText('use Cues in a spreadsheet');
  await expect(plan).toContainText('On air now: Host. Take it out first.');
  await expect(save).toBeDisabled();
  await data.screenshot({ path: test.info().outputPath('card.png') });
  await page.getByTestId('verb-out').click();
  await expect(save).toBeEnabled();

  // What is not ticked stays out, and without any tick there is nothing to save.
  for (const name of ['Late', 'Host', 'Topic']) await tick(name).uncheck();
  await expect(save).toBeDisabled();
  for (const name of ['Host', 'Topic']) await tick(name).check();
  await expect(save).toBeEnabled();

  // A word changed in the cue before the save is in the file.
  await page.getByTestId('select-cue').filter({ hasText: 'Topic' }).click();
  await page.getByTestId('cue-editor').getByLabel('Title').fill('Elections');
  await settleDurableWrites(page);
  await expect.poll(() => data.evaluate(async (id) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return JSON.stringify(loadShows().find((s) => s.id === id)!.cues);
  }, show)).toContain('Elections');
  await expect(save).toHaveText('Save the file…');
  await expect(save).toBeEnabled();
  await save.click();
  await expect(note).toContainText('Evening live.xlsx now fills 2 graphics.');
  expect(await connected(data, show)).toEqual({ graphics: 2, fields: 4, sources: 1 });
  await expect(data.getByTestId('data-source-state')).toHaveText('✓ Works');

  await page.getByTestId('select-cue').filter({ hasText: 'Host' }).click();
  await page.getByTestId('verb-take').click();
  const air = page.frameLocator('[data-testid="program-stage"] iframe[title="Host"]');
  await expect(air.getByText('Host one', { exact: true })).toBeVisible();
  await typeInFile(data, 'Evening live.xlsx', { 'Host!B4': 'Harriet Vane' });
  await expect(air.getByText('Harriet Vane', { exact: true })).toBeVisible({ timeout: 20_000 });

  // The file with the show's cues saved over it (#4829): one line says so, and what is on air stays.
  await data.evaluate(async (id) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const { bookView, makeBook } = await __noacgImport('/src/control/cueBook.ts');
    const { bookFile } = await __noacgImport('/src/control/bookFile.ts');
    const bytes = await bookFile(makeBook(bookView(loadShows().find((s) => s.id === id)!, true), () => crypto.randomUUID()).sheets);
    const to = await (await (await navigator.storage.getDirectory()).getFileHandle('Evening live.xlsx')).createWritable();
    await to.write(bytes as BufferSource);
    await to.close();
  }, show);
  await expect(data.getByTestId('data-source-problem')).toHaveText(['This is the file with the show’s cues, not the live file. Save the live file here again. The graphics keep their values.'], { timeout: 20_000 });
  await expect(air.getByText('Harriet Vane', { exact: true })).toBeVisible();
  const preview = page.frameLocator('iframe[title="Cue preview"]');
  await page.getByTestId('select-cue').filter({ hasText: 'Topic' }).click();
  await expect(preview.getByText('Elections', { exact: true })).toBeVisible();
});

test('a cue that gets words of its own while the save window is open: saved, not connected', async ({ page }) => {
  const show = await ownShow(page);
  const data = await openWorkspace(page, 'data');
  await data.getByTestId('make-sheet-open').click();
  await data.evaluate(async (id) => {
    const shows = await __noacgImport('/src/model/shows.ts');
    (window as unknown as Record<string, unknown>).showSaveFilePicker = async () => {
      const s = shows.loadShows().find((o) => o.id === id)!;
      const topic = s.graphics.find((g) => g.name === 'Topic')!;
      shows.addShowCue(id, topic.id, { label: 'Another', values: { [topic.template.fields[0].field]: 'Other' } });
      return (await navigator.storage.getDirectory()).getFileHandle('Evening live.xlsx', { create: true });
    };
  }, show);
  await data.getByTestId('make-sheet-save').click();
  await expect(data.getByTestId('make-sheet-note')).toContainText('Evening live.xlsx is saved but not connected');
  await expect(data.getByTestId('make-sheet-plan')).toContainText('Topic (its cues have words of their own)');
  expect(await connected(data, show)).toEqual(NOTHING);
  await expect(data.getByTestId('make-sheet-picks').getByRole('checkbox', { name: 'Host' })).toBeDisabled();
  await data.getByTestId('make-sheet-save').click();
  await expect(data.getByTestId('make-sheet-note')).toContainText('now fills 2 graphics.');
});

test('every template of the catalogue, twice in a production, goes on showing what it shows', async ({ page }) => {
  test.slow();
  await page.goto('/app');
  await awaitDurableReady(page);
  const found = await page.evaluate(async () => {
    const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
    const { liveBook, liveView, planLive } = await __noacgImport('/src/control/liveBook.ts');
    const variants = Object.values(CATALOG).flat();
    const wrong: string[] = [];
    const left = new Set<string>();
    const files: { bytes: number[]; rows: string[][] }[] = [];
    for (let from = 0; from < variants.length; from += 20) {
      const graphics = variants.slice(from, from + 20).flatMap((v) => ['one', 'two'].map((n) => ({ id: `${v.id} ${n}`, name: `${v.id} ${n}`, type: v.type, template: v.create({}), savedAt: '' })));
      const show = { id: 's', name: 'All', version: 2, createdAt: '', updatedAt: '', graphics, cues: graphics.map((g) => ({ id: `c-${g.id}`, sourceId: g.id, label: g.name, values: {} })) } as never;
      const view = liveView(show);
      const book = await liveBook(view, 'All', () => true);
      const plan = planLive(view, book.read, 's1', book);
      wrong.push(...plan.changes.map((c) => `${c.graphic} ${c.fieldId}`));
      for (const l of plan.left) left.add(`${l.graphic.slice(0, -4)}: ${l.why}`);
      files.push({ bytes: [...book.bytes], rows: book.read.rows });
    }
    return { wrong, left: [...left], files, all: variants.length };
  });
  expect(found.wrong).toEqual([]);
  // The formulas come to what NoaCG wrote in their place.
  for (const { bytes, rows } of found.files) {
    const read = await parseXlsx(await typeAndSave(new Uint8Array(bytes)), 'NoaCG');
    expect(read.ok && read.rows).toEqual(rows);
  }
  // Only what has nothing to type, or is filled in another way, stays out.
  expect(found.left.filter((l) => !/: (nothing in it can be typed in a file|a quiz board|a Join card, which NoaCG fills)$/.test(l))).toEqual([]);
});
