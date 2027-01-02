// covers: src/model/{durableStore,listLimit}.ts, src/components/save/{NearlyFull,StorageAlertDialog}.tsx, src/backend/syncController.ts
import { expect, test, type Page } from '@playwright/test';
import { awaitDurableReady } from './_durable';

// The browser's own limit for one stored value, met with real sizes: nothing here is injected. The order of
// events between tabs, and each way a save is refused, are in scripts/library-format.test.mjs.
test.skip(({ browserName }) => browserName !== 'chromium', 'Only Chromium has this limit at a size a test can reach.');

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
const names = (page: Page) => page.evaluate(async () => (await __noacgImport('/src/model/shows.ts')).loadShows().map((s) => s.name));

test('a browser nearly full of productions says so, and at the limit a save is refused in words that help', async ({ page }) => {
  await page.goto('/app#/home');
  await awaitDurableReady(page);
  expect(await addShow(page, 'First', 45)).toBeNull();
  await expect(page.getByTestId('home-page')).toBeVisible();
  await expect(page.getByTestId('nearly-full')).toHaveCount(0);

  expect(await addShow(page, 'Second', 10)).toBeNull();
  await expect(page.getByTestId('nearly-full')).toHaveText("This browser is nearly full of productions. Save one you don't need as a file, then delete it.");

  expect(await addShow(page, 'Third', 15)).toMatch(/^This browser can't hold more productions\./);
  await addShow(page, 'Third', 15, false);
  const alert = page.getByTestId('storage-alert');
  await expect(alert.getByTestId('storage-alert-error')).toHaveText("This browser can't hold more productions. This change was not saved, everything before it was. Save one of your own productions as a file, then delete it, and make the change again.");
  await expect(alert).not.toContainText('still open here');
  await expect(alert.getByTestId('storage-alert-total')).toHaveCount(0);
  await alert.getByRole('button', { name: 'Open my productions' }).click();
  await expect(page).toHaveURL(/#\/home\/productions/);

  await page.reload();
  await awaitDurableReady(page);
  expect((await names(page)).sort()).toEqual(['First', 'Second']);
  // Deleting works at the limit, and makes the room.
  expect(await page.evaluate(async () => {
    const shows = await __noacgImport('/src/model/shows.ts');
    shows.deleteShow(shows.loadShows().find((s) => s.name === 'First')!.id);
    return (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
  })).toBeNull();
  await expect(page.getByTestId('nearly-full')).toHaveCount(0);
  expect(await addShow(page, 'Third', 15)).toBeNull();
});

test('open graphics too large to keep: the alert sends nobody to a list', async ({ page }) => {
  await page.goto('/app#/home');
  await awaitDurableReady(page);
  await expect(page.getByTestId('home-page')).toBeVisible();
  await page.evaluate(async () => {
    const store = await __noacgImport('/src/model/durableStore.ts');
    store.durable.setItem('spx-gfx-project', `–${'A'.repeat(67e6)}`);
  });
  await expect(page.getByTestId('storage-alert-error')).toHaveText('The open graphics are too large for this browser to keep. They are still open here. Export or save them before you leave.');
  await expect(page.getByTestId('storage-alert-home')).toHaveCount(0);
});

test('a pull that does not fit says that the account has it, and loses nothing', async ({ page }) => {
  await page.goto('/app#/home');
  await awaitDurableReady(page);
  expect(await addShow(page, 'Here', 55)).toBeNull();
  const passes = await page.evaluate(async () => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const { runSync } = await __noacgImport('/src/backend/sync.ts');
    const { LocalStorageProvider, toStoredRecord } = await __noacgImport('/src/backend/storage.ts');
    const { fullList, notBroughtWords } = await __noacgImport('/src/model/listLimit.ts');
    const account = new Map<string, ReturnType<typeof toStoredRecord>>();
    const remote = {
      list: async (kind: string) => [...account.values()].filter((r) => r.kind === kind),
      get: async (kind: string, id: string) => account.get(`${kind}:${id}`) ?? null,
      put: async (r: ReturnType<typeof toStoredRecord>) => { account.set(`${r.kind}:${r.id}`, structuredClone(r)); },
      remove: async () => {},
    };
    const pass = async () => {
      const { failures } = await runSync(new LocalStorageProvider(), remote as never);
      return { said: failures.map((f) => { const list = fullList(f.message); return list === undefined ? f.message : notBroughtWords(list); }), here: shows.loadShows().map((s) => s.name), account: [...account.values()].filter((r) => !r.deleted).length };
    };
    const first = await pass();
    const own = shows.loadShows()[0], at = new Date().toISOString();
    const other = { ...own, id: 'other-show', name: 'Other', updatedAt: at, graphics: own.graphics.map((g) => ({ ...g, template: { ...g.template, assets: [{ ...g.template.assets![0], data: `data:image/png;base64,${'A'.repeat(15e6)}` }] } })) };
    account.set('show:other-show', toStoredRecord('show', 'other-show', other as never));
    const full = await pass();
    shows.deleteShow(own.id);
    await new Promise((done) => setTimeout(done, 20));
    return { first, full, room: await pass() };
  });
  expect(passes.first).toEqual({ said: [], here: ['Here'], account: 1 });
  expect(passes.full).toEqual({ said: ["Some productions in your account don't fit in this browser. They are safe in your account."], here: ['Here'], account: 2 });
  expect(passes.room.here).toEqual(['Other']);
  expect(passes.room.said).toEqual([]);
});
