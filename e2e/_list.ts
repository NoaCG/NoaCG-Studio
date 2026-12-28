// A list drawn as a table of boxes (src/components/fields/ListTable.tsx), read and filled as a whole.

import { expect, type Locator } from '@playwright/test';

/** Its rows, a cell each, without the empty row at the end. */
export const listRows = (list: Locator) =>
  list.locator('tbody tr').evaluateAll((rows) => rows.slice(0, -1).map((row) => [...row.querySelectorAll('input')].map((box) => box.value)));

/** Puts these lines in the table in place of the ones it holds, pasted as they stand. */
export async function fillList(list: Locator, text: string): Promise<void> {
  const lines = text.split('\n').length;
  await list.locator('[data-cell="0-0"]').evaluate((box, copied) => {
    const data = new DataTransfer();
    data.setData('text/plain', copied);
    box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
  const last = list.getByRole('button', { name: `Remove row ${lines + 1}`, exact: true });
  while (await last.count()) await last.click();
  await expect(list.locator('tbody tr')).toHaveCount(lines + 1);
}
