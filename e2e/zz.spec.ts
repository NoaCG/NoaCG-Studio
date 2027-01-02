import { test, type Page } from '@playwright/test';
import { awaitDurableReady } from './_durable';
/** A production holding a picture of `millions` of characters, and a dash, which doubles what it takes.
 *  Who waits for the save is told of a refusal; where nobody does, the app's alert is. */
const addShow = (page: Page, name: string, millions: number, waits = true) => page.evaluate(async ([name, millions, waits]) => {
  const shows = await __noacgImport('/src/model/shows.ts'), store = await __noacgImport('/src/model/durableStore.ts');
  const { createDefaultTemplate } = await __noacgImport('/src/templates/defaultTemplate.ts');
  const show = shows.buildShow(name, (id: string) => {
    shows.addGraphicToShow(id, { ...createDefaultTemplate(), name: 'Strap –', assets: [{ path: 'images/a.png', data: `data:image/png;base64,${'A'.repeat(millions * 1e6)}`, bytes: 1, kind: 'image' }] } as never);
  });
  return shows.addBuiltShow(show).error ?? (waits ? await store.commitDurableWrites() : null);
}, [name, millions, waits] as const);

const hook = (page: Page) => page.evaluate(() => {
  const out: string[] = (window as any).out = [];
  window.addEventListener('spx-storage-error', (e) => out.push('event ' + JSON.stringify((e as CustomEvent).detail)));
  const real = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (...a: never[]) { const t = real.apply(this, a); t.addEventListener('abort', () => out.push(`abort ${t.error?.name} ${t.error?.message}`)); t.addEventListener('complete', () => out.push('complete ' + a[1])); return t; } as never;
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (v: any, k: any) { const t0 = performance.now(); try { return put.call(this, v, k); } catch (e) { out.push('put threw ' + e); throw e; } finally { out.push(`put ${k} ${v?.length} wide ${/[^\x00-\xff]/.test(v)} ${Math.round(performance.now() - t0)} error ${this.transaction.error?.name}`); } } as never;
});
test('guarded', async ({ page }) => {
  page.on('console', (m) => console.log('PAGE', m.text().slice(0, 300))); page.on('framenavigated', (f) => console.log('NAV', f.url().slice(0, 80)));
  await page.goto('/app#/home'); await awaitDurableReady(page); await hook(page);
  for (const [n, m] of [['First', 45], ['Second', 10], ['Third', 15]] as const) console.log(n, await addShow(page, n, m));
  console.log(await page.evaluate(() => (window as any).out.join('\n')));
});
test('slot', async ({ page }) => {
  page.on('console', (m) => console.log('PAGE', m.text().slice(0, 300))); page.on('framenavigated', (f) => console.log('NAV', f.url().slice(0, 80))); page.on('pageerror', (e) => console.log('ERR', e));
  await page.goto('/app#/home'); await awaitDurableReady(page); await hook(page);
  await page.evaluate(async () => { (await __noacgImport('/src/model/durableStore.ts')).durable.setItem('spx-gfx-project', `–${'A'.repeat(67e6)}`); });
  await page.waitForTimeout(5000);
  console.log(await page.evaluate(async () => (window as any).out.join('\n') + JSON.stringify((await __noacgImport('/src/store/storageAlert.ts')).useStorageAlert.getState().alerts)));
});
