import { expect, type Page } from '@playwright/test';

// A show's cues in one Excel file (components/home/CueBookDialog.tsx): the browser's windows for files cannot
// be driven, so a file of its private folder stands in for the picked one, the same kind of handle.

/** What is typed: by the cue's name in its row, and the heading. A row named `+` is the next empty one. */
export type Cells = Record<string, Record<string, string>>;

/** The browser's windows for a file: the save window takes the offered name, the open window gives `file`. */
export const fileWindows = (page: Page, file: string) => page.evaluate((file) => {
  const w = window as unknown as Record<string, unknown>;
  const folder = () => navigator.storage.getDirectory();
  w.showSaveFilePicker = async ({ suggestedName }: { suggestedName: string }) => (await folder()).getFileHandle(suggestedName, { create: true });
  w.showOpenFilePicker = async () => [await (await folder()).getFileHandle(file)];
}, file);

/** Type into a graphic's tab as somebody would in Excel. */
export const typeInFile = (page: Page, file: string, tab: string, cells: Cells) => page.evaluate(async ({ file, tab, cells }) => {
  const { parseWorkbook } = await __noacgImport('/src/control/fileSource.ts');
  const { bookFile } = await __noacgImport('/src/control/bookFile.ts');
  const folder = await navigator.storage.getDirectory();
  const read = await parseWorkbook(await (await (await folder.getFileHandle(file)).getFile()).arrayBuffer());
  if (!read.ok) throw new Error(read.error);
  const rows = read.sheets.find((s) => s.name === tab)!.rows;
  for (const [name, typed] of Object.entries(cells)) {
    const row = name === '+' ? rows.find((r) => r.slice(0, -1).every((c) => !c))! : rows.find((r) => r[0] === name)!;
    for (const [heading, text] of Object.entries(typed)) row[rows[0].indexOf(heading)] = text;
  }
  const out = await (await folder.getFileHandle(file)).createWritable();
  await out.write(await bookFile(read.sheets.map((s) => ({ kind: 'hidden' as const, name: s.name, rows: s.rows }))) as BufferSource);
  await out.close();
}, { file, tab, cells });

export async function openCueBook(page: Page) {
  await page.getByTestId('rundown-add').click();
  await page.getByTestId('rundown-cue-book').click();
  await expect(page.getByTestId('cue-book')).toBeVisible();
}
export async function makeFile(page: Page, file: string) {
  await fileWindows(page, file);
  await openCueBook(page);
  await page.getByTestId('cue-book-make').click();
  await expect(page.getByTestId('cue-book-said')).toHaveText(`${file} is saved. Type in it, save it, then press Read again. If Excel shows a yellow bar, press Enable Editing.`);
}
