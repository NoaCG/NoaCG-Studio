// covers: {src/model/{durableStore,recordStore,library}.ts,src/components/home/GraphicRow.tsx}
// Many graphics that stand on their own, in both forms of the library, through the page a person uses.
import { test, expect, type Page } from '@playwright/test';
import { awaitDurableReady, settleDurableWrites } from './_durable';

const COUNT = Number(process.env.MANY ?? 238), EACH = Number(process.env.EACH ?? 18_000);
type One = [id: string, name: string, folder: string, deleted: boolean, digest: string];

const home = async (page: Page) => {
  await page.goto('/app#/home/graphics');
  await page.reload();
  await awaitDurableReady(page);
};
/** Every stored graphic, deleted ones too, with a digest of all it holds. */
const all = (page: Page): Promise<One[]> => page.evaluate(async () => {
  const { loadAllGraphics } = await __noacgImport('/src/model/library.ts');
  const out: [string, string, string, boolean, string][] = [];
  for (const g of loadAllGraphics()) {
    const sum = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(g)));
    out.push([g.id, g.name, g.folder ?? '', !!g.deleted, [...new Uint8Array(sum)].map((b) => b.toString(16).padStart(2, '0')).join('')]);
  }
  return out;
});
const byRecord = (page: Page) => page.evaluate(async () => (await __noacgImport('/src/model/durableStore.ts')).libraryStoredByRecord('spx-gfx-graphics'));
const problem = (page: Page) => page.evaluate(async () => (await __noacgImport('/src/model/durableStore.ts')).durableStoreHealth());
const row = (page: Page, name: string) => page.locator('[data-testid^="graphic-row-"]').filter({ has: page.getByText(name, { exact: true }) });
async function find(page: Page, name: string) {
  await page.getByTestId('home-search').fill(name);
  await expect(row(page, name)).toHaveCount(1);
  return row(page, name);
}
async function rename(page: Page, from: string, to: string) {
  await (await find(page, from)).getByTestId('row-menu').click();
  await page.getByTestId('rename-graphic').click();
  await page.getByTestId('rename-input').fill(to);
  await page.getByTestId('rename-input').press('Enter');
  await find(page, to);
}
async function duplicate(page: Page, name: string) {
  await (await find(page, name)).getByTestId('row-menu').click();
  await page.getByTestId('duplicate-graphic').click();
  await expect(row(page, `${name} copy`)).toHaveCount(1);
}
async function remove(page: Page, name: string) {
  await (await find(page, name)).getByTestId('row-menu').click();
  await page.getByTestId('delete-graphic').click();
  await page.getByTestId('delete-graphic').click();
  await expect(row(page, name)).toHaveCount(0);
}
async function restore(page: Page, name: string) {
  await (await find(page, name)).getByTestId('row-menu').click();
  await page.getByTestId('restore-graphic').click();
  await expect(page.getByTestId('bulk-note')).toContainText('Restored the previous version', { timeout: 30_000 });
}
/** Four things a person does, and what must be stored after a reload: those four, and nothing else touched. */
async function work(page: Page, n: number) {
  const before = new Map((await all(page)).map((g) => [g[0], g]));
  const id = (name: string) => [...before.values()].find((g) => g[1] === name && !g[3])![0];
  const [a, b, c, d] = [n, n + 1, n + 2, n + 3].map((i) => `Strap – ${i}`);
  const [renamed, gone, restored] = [id(a), id(c), id(d)];
  const t = Date.now();
  await rename(page, a, `Äänestys – ${n}`);
  await duplicate(page, b);
  await remove(page, c);
  await restore(page, d);
  await settleDurableWrites(page);
  const took = Date.now() - t;
  await home(page);
  const now = await all(page);
  expect(now.length).toBe(before.size + 1);
  for (const g of now) {
    const was = before.get(g[0]);
    if (!was) expect(g[1]).toBe(`${b} copy`);
    else if (g[0] === renamed) expect([g[1], g[3]]).toEqual([`Äänestys – ${n}`, false]);
    else if (g[0] === gone) expect(g[3]).toBe(true);
    else if (g[0] === restored) { expect(g[3]).toBe(false); expect(g[4]).not.toBe(was[4]); }
    else expect(g).toEqual(was);
  }
  expect((await problem(page)).unreadable).toBe(0);
  return took;
}
async function move(page: Page, form: 'records' | 'text') {
  const before = await all(page);
  await page.evaluate((f) => localStorage.setItem('noacg-library-format', f), form);
  const t = Date.now();
  await home(page);
  await expect.poll(() => byRecord(page), { timeout: 120_000 }).toBe(form === 'records');
  const took = Date.now() - t;
  expect(await all(page)).toEqual(before);
  await home(page);
  expect(await byRecord(page)).toBe(form === 'records');
  expect(await all(page)).toEqual(before);
  return took;
}

test('many graphics on their own: rename, duplicate, delete and restore, there, back and there again', async ({ page, context, browserName }) => {
  test.setTimeout(900_000);
  await home(page);
  const chars = await page.evaluate(async ([count, each]) => {
    const { createGraphics, upsertGraphics } = await __noacgImport('/src/model/library.ts');
    const { createDefaultTemplate } = await __noacgImport('/src/templates/defaultTemplate.ts');
    const noise = (n: number) => { let s = ''; while (s.length < each) s += Math.random().toString(36).slice(2); return `data:font/woff2;base64,${n}${s.slice(0, each)}`; };
    const made = createGraphics(Array.from({ length: count }, (_, i) => {
      const template = { ...createDefaultTemplate(), name: `Strap – ${i}` };
      return { template: { ...template, assets: [...template.assets, { path: `fonts/f${i}.woff2`, data: noise(i) }] }, name: template.name, ...(i % 3 ? {} : { folder: 'League' }) };
    }));
    if (made.error) throw new Error(made.error);
    const error = upsertGraphics(made.docs.map((g) => ({ ...g, previous: { template: { ...g.template, css: `${g.template.css}\n/* earlier */` }, baseline: g.baseline, entries: g.entries, activeEntryId: g.activeEntryId, replacedAt: '2026-12-01T00:00:00.000Z' } } as typeof g)));
    if (error) throw new Error(error);
    return JSON.stringify((await __noacgImport('/src/model/library.ts')).loadAllGraphics()).length;
  }, [COUNT, EACH]);
  await settleDurableWrites(page);
  const times: Record<string, number> = {};
  times.workText = await work(page, 10);
  times.toRecords = await move(page, 'records');
  times.workRecords = await work(page, 20);
  // Another tab sees a rename, and its own deletion arrives here.
  const other = await context.newPage();
  await home(other);
  await rename(page, 'Strap – 30', 'From the first tab');
  await expect.poll(async () => (await all(other)).some((g) => g[1] === 'From the first tab')).toBe(true);
  await remove(other, 'Strap – 31');
  await settleDurableWrites(other);
  await expect.poll(async () => (await all(page)).find((g) => g[1] === 'Strap – 31')?.[3]).toBe(true);
  await other.close();
  times.toText = await move(page, 'text');
  times.workTextAgain = await work(page, 40);
  times.toRecordsAgain = await move(page, 'records');
  times.workRecordsAgain = await work(page, 50);
  const last = await all(page);
  const fresh = await context.newPage();
  await home(fresh);
  expect(await all(fresh)).toEqual(last);
  console.log(JSON.stringify({ browserName, graphics: last.length, millionCharacters: Math.round(chars / 1e5) / 10, times }));
});
