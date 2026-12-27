// covers: src/components/home/CueBookDialog.tsx, src/control/{cueBook,cueBookMemory,bookFile,fileHandles}.ts
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { awaitDurableReady, settleDurableWrites } from './_durable';
import { parkFocusOffControls } from './_keys';
import { refuseNextProductionSave } from './_storage';

// The show's cues in one Excel file (issue #4636): the presses. The rules of the file and of the list are
// scripts/cues-in-a-spreadsheet.test.mjs. The browser's windows for files cannot be driven, so a file of its
// private folder stands in for the picked one: the same kind of handle.

type Cells = Record<string, Record<string, string>>;
const FILE = 'Talk show.xlsx';

async function talkShow(page: Page, hostedSlug?: string) {
  await page.goto('/app');
  await awaitDurableReady(page);
  const ids = await page.evaluate(async (hostedSlug) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const show = m.createShowNamedChecked('Talk show').show;
    m.addGraphicToShow(show.id, { ...variantsFor('lower-third')[0].create({}), name: 'Guest' });
    const [first] = m.loadShows().find((s) => s.id === show.id)!.cues!;
    const saved = m.loadShows().find((s) => s.id === show.id)!;
    const key = (title: string) => saved.graphics[0].template.fields.find((f) => f.title === title)!.field;
    const values = (name: string, title: string) => ({ [key('Name')]: name, [key('Title')]: title });
    m.updateShowCue(show.id, first.id, { label: 'Anna', values: values('Anna Berg', 'Host') });
    m.addShowCue(show.id, first.sourceId, { label: 'Ben', values: values('Ben Lind', 'Baker') });
    m.addShowCue(show.id, first.sourceId, { label: 'Cleo', values: values('Cleo Moss', 'Singer') });
    const now = m.loadShows().find((s) => s.id === show.id)!;
    if (hostedSlug) m.upsertShow({ ...now, hostedSlug });
    return { show: show.id, title: key('Title') };
  }, hostedSlug);
  await settleDurableWrites(page);
  await page.goto(`/app#/production/${ids.show}`);
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });
  return ids;
}

/** The browser's windows for a file: the save window takes the offered name, the open window gives `file`. */
const fileWindows = (page: Page, file = FILE) => page.evaluate((file) => {
  const w = window as unknown as Record<string, unknown>;
  const folder = () => navigator.storage.getDirectory();
  w.showSaveFilePicker = async ({ suggestedName }: { suggestedName: string }) => (await folder()).getFileHandle(suggestedName, { create: true });
  w.showOpenFilePicker = async () => [await (await folder()).getFileHandle(file)];
}, file);

/** Type into the file as somebody would in Excel: by the cue's name now in its row, and the heading. A row
 *  named `+` is the next empty one. */
const typeInFile = (page: Page, cells: Cells, to = FILE) => page.evaluate(async ({ from, to, cells }) => {
  const { parseWorkbook } = await __noacgImport('/src/control/fileSource.ts');
  const { bookFile } = await __noacgImport('/src/control/bookFile.ts');
  const folder = await navigator.storage.getDirectory();
  const read = await parseWorkbook(await (await (await folder.getFileHandle(from)).getFile()).arrayBuffer());
  if (!read.ok) throw new Error(read.error);
  const rows = read.sheets.find((s) => s.name === 'Guest')!.rows;
  for (const [name, typed] of Object.entries(cells)) {
    const row = name === '+' ? rows.find((r) => r.slice(0, -1).every((c) => !c))! : rows.find((r) => r[0] === name)!;
    for (const [heading, text] of Object.entries(typed)) row[rows[0].indexOf(heading)] = text;
  }
  const out = await (await folder.getFileHandle(to, { create: true })).createWritable();
  await out.write(await bookFile(read.sheets.map((s) => ({ kind: 'hidden' as const, name: s.name, rows: s.rows }))) as BufferSource);
  await out.close();
}, { from: FILE, to, cells });

const cues = (page: Page, show: string, title: string) => page.evaluate(async ({ show, title }) => {
  const { loadShows } = await __noacgImport('/src/model/shows.ts');
  return loadShows().find((s) => s.id === show)!.cues!.map((c) => `${c.label}: ${c.values[title]}`);
}, { show, title });

async function open(page: Page) {
  await page.getByTestId('rundown-add').click();
  await page.getByTestId('rundown-cue-book').click();
  await expect(page.getByTestId('cue-book')).toBeVisible();
}
async function makeFile(page: Page) {
  await fileWindows(page);
  await open(page);
  await page.getByTestId('cue-book-make').click();
  await expect(page.getByTestId('cue-book-said')).toHaveText(`${FILE} is saved. Type in it, save it, then press Read again.`);
}
async function choose(page: Page, file: { name: string; mimeType: string; buffer: Buffer }) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('cue-book-choose').click();
  await (await chooser).setFiles(file);
}
const line = (page: Page, name: string) => page.getByTestId('cue-book-line').filter({ hasText: name });

test('the file is saved, typed in and read: only the press on the list changes cues, and one Undo takes it back', async ({ page }) => {
  const { show, title } = await talkShow(page);
  const before = ['Anna: Host', 'Ben: Baker', 'Cleo: Singer'];
  await makeFile(page);
  await page.getByTestId('cue-book-read').click();
  await expect(page.getByTestId('cue-book-title')).toHaveText('Nothing to change');
  await page.getByTestId('cue-book-close').click();

  // Anna goes on air, and somebody types in Excel.
  await page.getByTestId('select-cue').filter({ hasText: 'Anna' }).click();
  await page.getByTestId('verb-take').click();
  const air = page.frameLocator('[data-testid="program-stage"] iframe[title="Guest"]');
  await expect(air.getByText('Host', { exact: true })).toBeVisible();
  await typeInFile(page, { Anna: { Title: 'Presenter' }, Ben: { Title: 'Baker, Kallio' }, '+': { Name: 'Dora Holm', Title: 'Poet' } });

  // What is still being typed in the cue editor is saved first.
  await page.getByTestId('select-cue').filter({ hasText: 'Cleo' }).click();
  await page.getByTestId('cue-editor').getByLabel('Title').fill('Soprano');
  await open(page);
  await page.getByTestId('cue-book-read').click();
  await expect(page.getByTestId('cue-book-title')).toHaveText('2 cues to change, 1 new');
  await expect(page.getByTestId('cue-book-file')).toContainText(`${FILE}, saved today`);
  await expect(line(page, 'Anna')).toContainText('On air now');
  await expect(line(page, 'Anna').getByRole('checkbox')).not.toBeChecked();
  await expect(line(page, 'Ben')).toContainText('Title: Baker Baker, Kallio');
  await expect(line(page, 'Ben').getByRole('checkbox')).toBeChecked();
  await expect(line(page, 'Dora Holm')).toContainText('New cue');
  await expect(page.getByTestId('cue-book-differs')).toContainText('1 cue differs from the file');
  await expect(page.getByTestId('cue-book-change')).toHaveText('Change 1 cue, add 1');
  await page.screenshot({ path: test.info().outputPath('list.png') });
  expect(await cues(page, show, title)).toEqual([before[0], before[1], 'Cleo: Soprano']);

  // Ticked by hand, the cue on air is changed too, and the output keeps its words until Update.
  await line(page, 'Anna').getByRole('checkbox').check();
  await page.getByTestId('cue-book-change').click();
  await expect(page.getByTestId('cue-book')).toBeHidden();
  await expect(page.getByTestId('rundown-note')).toHaveText(`✓ 2 cues changed, 1 cue added from ${FILE}.`);
  expect(await cues(page, show, title)).toEqual(['Anna: Presenter', 'Ben: Baker, Kallio', 'Cleo: Soprano', 'Dora Holm: Poet']);
  await expect(air.getByText('Host', { exact: true })).toBeVisible();

  await settleDurableWrites(page);
  await parkFocusOffControls(page);
  await page.keyboard.press('Control+z');
  await expect.poll(() => cues(page, show, title)).toEqual([before[0], before[1], 'Cleo: Soprano']);
  await settleDurableWrites(page);

  // After a reload the file is still known, and nothing that was undone is ticked by itself.
  await page.reload();
  await open(page);
  await page.getByTestId('cue-book-read').click();
  await expect(page.getByTestId('cue-book-differs')).toContainText('3 cues differ from the file');
  await expect(line(page, 'Dora Holm').getByRole('checkbox')).not.toBeChecked();
});

test('a list that is out of date, a save that fails and a new file over unread words change nothing', async ({ page }) => {
  const { show, title } = await talkShow(page);
  // Ben is the cue in the editor all along.
  await page.getByTestId('select-cue').filter({ hasText: 'Ben' }).click();
  await makeFile(page);
  await typeInFile(page, { Ben: { Title: 'Cook' } });

  // A new file would leave Ben's title behind.
  await page.getByTestId('cue-book-new').click();
  await expect(page.getByTestId('cue-book-unread')).toContainText('has 1 change that NoaCG has not taken');

  await page.getByTestId('cue-book-read').click();
  await expect(line(page, 'Ben').getByRole('checkbox')).toBeChecked();
  // Another page of the same production changes the cue while the list is open.
  const other = await page.context().newPage();
  await other.goto('/app');
  await awaitDurableReady(other);
  await other.evaluate(async ({ show, title }) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const ben = m.loadShows().find((s) => s.id === show)!.cues!.find((c) => c.label === 'Ben')!;
    m.updateShowCue(show, ben.id, { values: { ...ben.values, [title]: 'Chef' } });
  }, { show, title });
  await settleDurableWrites(other);
  await other.close();
  await page.getByTestId('cue-book-change').click();
  await expect(page.getByTestId('cue-book-said')).toHaveText('The production has changed. Look again.');
  await expect(line(page, 'Ben')).toContainText('Changed in both');
  await expect(line(page, 'Ben')).toContainText('NoaCG has “Chef”, the file “Cook”');
  await expect(line(page, 'Ben').getByRole('checkbox')).not.toBeChecked();
  expect(await cues(page, show, title)).toEqual(['Anna: Host', 'Ben: Chef', 'Cleo: Singer']);

  await line(page, 'Ben').getByRole('checkbox').check();
  await refuseNextProductionSave(page);
  await page.getByTestId('cue-book-change').click();
  await expect(page.getByTestId('cue-book-said')).toContainText('No cue was changed');
  expect(await cues(page, show, title)).toEqual(['Anna: Host', 'Ben: Chef', 'Cleo: Singer']);
  await page.getByTestId('cue-book-change').click();
  await expect(page.getByTestId('cue-book')).toBeHidden();
  expect(await cues(page, show, title)).toEqual(['Anna: Host', 'Ben: Cook', 'Cleo: Singer']);
  await expect(page.getByTestId('cue-editor').getByLabel('Title')).toHaveValue('Cook');
});

test('without the browser’s file windows the file is downloaded and chosen, and another production’s is refused', async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as unknown as Record<string, unknown>).showSaveFilePicker;
    delete (window as unknown as Record<string, unknown>).showOpenFilePicker;
  });
  const { show, title } = await talkShow(page, 'not-reached');
  await open(page);
  const download = page.waitForEvent('download');
  await page.getByTestId('cue-book-make').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe(FILE);
  const made = await readFile(await file.path());
  const mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  await expect(page.getByTestId('cue-book-said')).toHaveText(`${FILE} is in your downloads. Type in it, save it, then choose it here.`);
  await expect(page.getByTestId('cue-book-choose')).toBeEnabled();
  await choose(page, { name: FILE, mimeType, buffer: made });
  await expect(page.getByTestId('cue-book-title')).toHaveText('Nothing to change');
  await page.getByTestId('cue-book-close').click();

  // This page cannot tell what is on air, so nothing is ticked for the person.
  const bytes = await page.evaluate(async (from) => {
    const { parseWorkbook } = await __noacgImport('/src/control/fileSource.ts');
    const { bookFile } = await __noacgImport('/src/control/bookFile.ts');
    const read = await parseWorkbook(new Uint8Array(from));
    if (!read.ok) throw new Error(read.error);
    const rows = read.sheets.find((s) => s.name === 'Guest')!.rows;
    rows.find((r) => r[0] === 'Ben')![rows[0].indexOf('Title')] = 'Cook';
    return [...await bookFile(read.sheets.map((s) => ({ kind: 'hidden' as const, name: s.name, rows: s.rows })))];
  }, [...made]);
  const typed = { name: FILE, mimeType, buffer: Buffer.from(bytes) };
  await open(page);
  await choose(page, typed);
  await expect(page.getByTestId('cue-book')).toContainText('What is on air is not known now, so nothing is ticked.');
  await line(page, 'Ben').getByRole('checkbox').check();
  await page.getByTestId('cue-book-change').click();
  await expect(page.getByTestId('rundown-note')).toContainText('✓ 1 cue changed from Talk show.xlsx. Publish changes brings them to the hosted control page.');
  expect(await cues(page, show, title)).toEqual(['Anna: Host', 'Ben: Cook', 'Cleo: Singer']);

  await talkShow(page);
  await open(page);
  await choose(page, typed);
  await expect(page.getByTestId('cue-book-other')).toHaveText('This file was made for Talk show. Make one for this production.');
  await choose(page, { name: 'guests.xlsx', mimeType, buffer: Buffer.from('not a workbook') });
  await expect(page.getByTestId('cue-book-said')).toContainText('guests.xlsx could not be read');
});

test('every template of the catalogue comes back from its file with nothing to change', async ({ page }) => {
  test.slow();
  await page.goto('/app');
  await awaitDurableReady(page);
  const found = await page.evaluate(async () => {
    const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
    const { bookView, listChanges, makeBook, newMemory, readBook } = await __noacgImport('/src/control/cueBook.ts');
    const { bookFile } = await __noacgImport('/src/control/bookFile.ts');
    const { parseWorkbook } = await __noacgImport('/src/control/fileSource.ts');
    const wrong: string[] = [];
    const variants = Object.values(CATALOG).flat();
    let tabs = 0;
    for (let from = 0; from < variants.length; from += 40) {
      const graphics = variants.slice(from, from + 40).map((v, i) => ({ id: `g${i}`, name: `${v.id} ${i}`, template: v.create({}), savedAt: '' }));
      const show = { id: 's', name: 'All', version: 2, createdAt: '', updatedAt: '', graphics, cues: graphics.map((g) => ({ id: `c-${g.id}`, sourceId: g.id, label: g.name, values: Object.fromEntries((g.template.fields ?? []).map((f) => [f.field, String(f.value ?? '')])) })) } as never;
      const view = bookView(show, true);
      const made = makeBook(view, () => crypto.randomUUID());
      const read = await parseWorkbook(await bookFile(made.sheets));
      if (!read.ok) { wrong.push(read.error); continue; }
      const book = readBook(read.sheets);
      if (!book.ok) { wrong.push(book.error); continue; }
      tabs += book.book.graphics.length;
      const list = listChanges(view, book.book, { chosen: false, memory: newMemory(made) }, { cues: new Set(), folders: new Set() });
      wrong.push(...[...list.lines, ...list.differs].map((l) => l.name), ...list.problems);
    }
    return { wrong, tabs, all: variants.length };
  });
  expect(found.wrong).toEqual([]);
  expect(found.tabs).toBeGreaterThan(found.all / 2);
});
