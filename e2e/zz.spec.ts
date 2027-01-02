import { test } from '@playwright/test';
import { awaitDurableReady } from './_durable';
test('z', async ({ page }) => {
  page.on('console', (m) => console.log('PAGE', m.text().slice(0, 300)));
  await page.goto('/app#/home'); await awaitDurableReady(page);
  console.log(await page.evaluate(async () => {
    const out: string[] = [];
    const store = await __noacgImport('/src/model/durableStore.ts');
    window.addEventListener('spx-storage-error', (e) => out.push('event ' + JSON.stringify((e as CustomEvent).detail)));
    const real = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...a: never[]) { const t = real.apply(this, a); t.addEventListener('abort', () => out.push(`abort ${t.error?.name} ${t.error?.message}`)); t.addEventListener('complete', () => out.push('complete ' + a[1])); return t; } as never;
    for (const key of ['spx-gfx-project', 'spx-gfx-shows']) {
    const t0 = performance.now();
    store.durable.setItem(key, key.endsWith('shows') ? JSON.stringify([{ id: 'x', name: '–' + 'A'.repeat(67e6), graphics: [] }]) : `–${'A'.repeat(67e6)}`);
    await new Promise((r) => setTimeout(r, 4000));
    out.push(key, String(t0)); }
    return out.join('\n');
  }));
});
