// The show an operator tries the dashboard with: ../_rehearsal.ts opened once on the offline page and
// everything the browser stored for it written to show.json. ./pack.mjs says how the pieces are used.
import { writeFileSync } from 'node:fs';
import { test } from '@playwright/test';
import { settleDurableWrites } from '../../_durable';
import { fakeBridge, seedSettings } from '../../_fakeBridge';
import { SERVER, openRehearsal } from '../_rehearsal';

test('write the show', async ({ page }, info) => {
  await seedSettings(page);
  await fakeBridge(page, SERVER);
  const consent = page.getByTestId('analytics-consent');
  await page.addLocatorHandler(consent, () => consent.getByRole('button', { name: 'No thanks' }).click());
  const id = await openRehearsal(page, info.outputDir);
  await settleDurableWrites(page);
  const stored = await page.evaluate(() => new Promise<{ local: Record<string, string>; kv: [string, unknown][] }>((resolve, reject) => {
    const open = indexedDB.open('noacg-studio');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const store = open.result.transaction('kv').objectStore('kv');
      const keys = store.getAllKeys();
      const values = store.getAll();
      values.onsuccess = () => resolve({ local: { ...localStorage }, kv: keys.result.map((k, i) => [String(k), values.result[i]]) });
    };
  }));
  writeFileSync(new URL('./show.json', import.meta.url), JSON.stringify({ id, ...stored }));
});
