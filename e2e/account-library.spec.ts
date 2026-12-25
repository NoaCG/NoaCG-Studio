// runs on: dev server - the sharing walk swaps src/backend/config.ts over the network, to stand in a cloud
// covers: src/backend/**
//
// Which account's library the page shows: the key naming (model/accountScope.ts) and every
// module that stores a per-account record under it.
// covers: src/model/{accountScope,brand}.ts
// covers: src/components/home/{ShareWithNoacgDialog,GraphicRow}.tsx
//
// Restricted-network resilience (docs/GOALS.md "the SVG road"): the boot watchdog and the
// inline connection check live in app.html, the hydration timeout in the durable store, and
// the app-level notice in its own component - a change to any of them must run the spec
// that boots with the network or the storage broken. src/model and src/main are CORE, so
// for them this line documents the pairing; for app.html (otherwise unmapped, so it
// escalated by accident) and the notice component it IS the mapping. flows rides along on
// app.html because that file frames every /app load.
// durableStore also owns CROSS-TAB safety: its mirror is per-tab and every model mutator is a
// read-modify-WHOLE-RECORD write, so a change here can silently reintroduce one tab eating
// another tab's work (docs/INTERACTIVE_PLAYOUT_PLAN.md, and cross-tab.spec.ts's own header).
// covers: {app.html,src/model/durableStore.ts,src/main.tsx,src/components/StorageHealthNotice.tsx}
//
// Graphics are account-bound: a second account on the same browser must never see the first
// one's library. Auth and sync are sprint surfaces, and this is their isolation pin.
// focus

import { test, expect, type Page } from '@playwright/test';
import { conditionalUpdate } from './_cloudDocuments';
import { awaitDurableReady, settleDurableWrites } from './_durable';

// GRAPHICS ARE ACCOUNT-BOUND (src/backend/accountLibrary.ts, src/model/accountScope.ts).
//
// The browser used to keep ONE library whoever signed in, so a second account created on the
// same machine opened Home onto the first account's graphics and productions - and its first
// sync pushed copies of them into its own cloud. Every account now keeps its own library on the
// device and only the one in use is loaded. This drives the moves directly, with no backend:
// a real sign-in only adds the cloud, and the cloud half (never re-minting a foreign record) is
// pinned in sync.spec.ts.

/** Graphic names in the library the page is showing, read once the mirror is loaded. */
async function libraryNames(page: Page): Promise<string[]> {
  await awaitDurableReady(page);
  return page.evaluate(async () => {
    const { loadGraphics } = await __noacgImport('/src/model/library.ts');
    return loadGraphics().map((g) => g.name);
  });
}

/** Ask for `account`'s library where the move reloads the page, and wait for the reload. */
async function switchAndReload(page: Page, account: string | null): Promise<void> {
  const reloaded = page.waitForEvent('load');
  await page.evaluate(async (target) => {
    const { bindLibraryToAccount, releaseLibrary } = await __noacgImport('/src/backend/accountLibrary.ts');
    // Not awaited: the page reloads out from under it.
    void (target ? bindLibraryToAccount(target) : releaseLibrary());
  }, account);
  await reloaded;
}

test('each account sees only its own library on a shared browser', async ({ page }) => {
  await page.goto('/app');
  await awaitDurableReady(page);

  // Work made while signed out, in the signed-out workspace.
  await page.evaluate(async () => {
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const { error } = createGraphic(variantsFor('lower-third')[0].create({}), { name: 'Made by A', packageId: null });
    if (error) throw new Error(error);
  });
  await settleDurableWrites(page);

  // Signing in opens a separate account workspace. Anonymous work is never silently adopted.
  await switchAndReload(page, 'account-a');
  expect(await libraryNames(page)).toEqual([]);
  await page.evaluate(async () => {
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const { error } = createGraphic(variantsFor('lower-third')[0].create({}), { name: 'Made by A', packageId: null });
    if (error) throw new Error(error);
  });
  await settleDurableWrites(page);
  expect(await libraryNames(page)).toEqual(['Made by A']);
  expect(await page.evaluate(() => localStorage.getItem('spx-gfx-account'))).toBe('account-a');

  // A reload keeps showing A's library.
  await page.reload();
  expect(await libraryNames(page)).toEqual(['Made by A']);

  // A's own words in the Create-with-AI setup draft are A's too, like the graphics.
  await page.evaluate(async () => {
    const { emptyGenerationSpec, saveSpecDraft } = await __noacgImport('/src/model/generationSpec.ts');
    saveSpecDraft({ ...emptyGenerationSpec(), styleNotes: 'A private style note' });
  });

  // Account B signs in on the same browser: A's work is NOT shown to B.
  await switchAndReload(page, 'account-b');
  expect(await libraryNames(page)).toEqual([]);
  expect(
    await page.evaluate(async () => {
      const { loadSpecDraft } = await __noacgImport('/src/model/generationSpec.ts');
      return loadSpecDraft();
    }),
  ).toBeNull();
  await page.goto('/app#/home');
  await expect(page.getByTestId('home-page')).toBeVisible();
  await expect(page.getByText('Made by A')).toHaveCount(0);

  // B signs out: anonymous work is still in its separate workspace.
  await switchAndReload(page, null);
  expect(await page.evaluate(() => localStorage.getItem('spx-gfx-account'))).toBeNull();
  expect(await libraryNames(page)).toEqual(['Made by A']);

  // A signs back in: A's library is exactly where A left it.
  await switchAndReload(page, 'account-a');
  expect(await libraryNames(page)).toEqual(['Made by A']);
  expect(
    await page.evaluate(async () => {
      const { loadSpecDraft } = await __noacgImport('/src/model/generationSpec.ts');
      return loadSpecDraft()?.styleNotes ?? null;
    }),
  ).toBe('A private style note');
});

// SHARE ONE GRAPHIC WITH NOACG (#3436 AC-6). The cloud here is a mock that keeps what is sent; the
// database's own half (whose graphic, one copy, withdrawal) is walked in configured/account.spec.ts.
test('one graphic is shared with NoaCG on purpose, after saying what is copied, and withdrawn', async ({ page }) => {
  const owner = '00000000-0000-4000-8000-000000000001';
  const user = { id: owner, aud: 'authenticated', role: 'authenticated', email: 'share@example.invalid', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' };
  const expires = Math.floor(Date.now() / 1000) + 3600;
  const token = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ sub: owner, exp: expires, role: 'authenticated' })).toString('base64url')}.test`;
  type Row = { id: string; kind: string; body: { updatedAt?: string }; deleted: boolean };
  const rows = new Map<string, Row>();
  const shares = new Map<string, { note: string }>();
  let refuse = false;
  let refuseSaves = false;
  await page.route('**/src/backend/config.ts*', (route) => route.fulfill({ contentType: 'text/javascript', body: "export function loadBackendConfig(){return {url:'https://cloudmock.invalid',anonKey:'test-public-key'}};export function isBackendConfigured(){return true}" }));
  await page.addInitScript(({ user, token, expires }) => {
    if (window.top !== window) return;
    localStorage.setItem('spx-gfx-account', user.id);
    localStorage.setItem('sb-cloudmock-auth-token', JSON.stringify({ access_token: token, refresh_token: 'test-refresh', expires_in: 3600, expires_at: expires, token_type: 'bearer', user }));
  }, { user, token, expires });
  await page.route('https://cloudmock.invalid/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const respond = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => {});
    if (url.pathname === '/auth/v1/user') return respond(user);
    if (url.pathname.startsWith('/storage/v1/object/')) return respond({ Key: 'stored' });
    if (url.pathname.startsWith('/rest/v1/rpc/review_')) {
      if (refuse) return respond({ code: 'XX000', message: 'internal detail' }, 500);
      const { p_graphic: id, p_version: version, p_note: note } = request.postDataJSON();
      if (url.pathname.endsWith('/review_share') && rows.get(id)?.body.updatedAt === version) shares.set(id, { note });
      if (url.pathname.endsWith('/review_unshare')) shares.delete(id);
      return respond(shares.has(id) ? '2026-12-24T10:00:00+00:00' : null);
    }
    if (url.pathname === '/rest/v1/documents') {
      if (request.method() === 'GET') {
        const found = [...rows.values()].filter((row) => row.kind === url.searchParams.get('kind')?.replace('eq.', ''));
        return respond(url.searchParams.get('select')?.includes('body,') ? found : found.map((row) => ({ id: row.id, deleted: row.deleted, updatedAt: row.body.updatedAt })));
      }
      if (refuseSaves) return respond({ code: 'XX000', message: 'internal detail' }, 500);
      if (request.method() === 'POST') {
        const row = request.postDataJSON() as Row;
        rows.set(row.id, row);
        return respond({ body: row.body });
      }
      return respond(conditionalUpdate(url, rows, request.postDataJSON()));
    }
    if (url.pathname === '/rest/v1/rpc/team_overview') return respond({ code: 'PGRST202', message: 'Could not find the function' }, 404);
    return respond([]);
  });

  await page.goto('/app#/home/graphics');
  await awaitDurableReady(page);
  // An account's library refuses every write until the page has read its session.
  await expect(page.getByRole('button', { name: 'Sync: Synced' })).toBeVisible();
  const id = await page.evaluate(async () => {
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const { doc, error } = createGraphic(variantsFor('lower-third')[0].create({}), { name: 'Match strap', packageId: null });
    if (error) throw new Error(error);
    return doc.id;
  });
  await settleDurableWrites(page);
  await page.reload();

  const open = async () => {
    const row = page.getByTestId(`graphic-row-${id}`);
    await row.getByTestId('row-menu').click();
    await page.getByTestId('share-graphic-noacg').click();
  };
  const dialog = page.getByTestId('share-noacg');

  // It says what is copied, who sees it and for how long, and sends nothing until Share is pressed.
  await open();
  await expect(dialog).toContainText('NoaCG gets a copy of “Match strap” with its texts and images.');
  await expect(dialog).toContainText('Only people at NoaCG who review graphics see it.');
  await expect(dialog).toContainText('deleted after 12 months, or when you stop sharing or delete the graphic');
  await expect(page.getByTestId('share-noacg-send')).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(shares.size).toBe(0);

  // A refusal is said in plain words and nothing claims to be shared.
  await open();
  await expect(page.getByTestId('share-noacg-send')).toBeEnabled();
  await page.getByTestId('share-noacg-note').fill('the clock is hard to read');
  refuse = true;
  await page.getByTestId('share-noacg-send').click();
  await expect(page.getByTestId('share-noacg-error')).toHaveText('The graphic could not be shared. Try again later.');
  await expect(page.getByTestId('share-noacg-state')).toHaveCount(0);
  refuse = false;

  // An edit the cloud would not take is never shared as the version before it.
  refuseSaves = true;
  await page.evaluate(async (graphicId) => {
    const { updateGraphic } = await __noacgImport('/src/model/library.ts');
    updateGraphic(graphicId, { name: 'Match strap' });
  }, id);
  await page.getByTestId('share-noacg-send').click();
  await expect(page.getByTestId('share-noacg-error')).toContainText('not saved to your account yet');
  expect(shares.size).toBe(0);
  refuseSaves = false;
  await page.getByTestId('share-noacg-send').click();
  await expect(page.getByTestId('share-noacg-state')).toContainText('“Match strap” has been shared since');
  expect(shares.get(id)).toEqual({ note: 'the clock is hard to read' });

  // The same place says so later, and stops it.
  await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
  await open();
  await page.getByTestId('share-noacg-stop').click();
  await expect(page.getByTestId('share-noacg-send')).toBeVisible();
  expect(shares.size).toBe(0);
  await page.keyboard.press('Escape');
  await expect(dialog, 'Escape still closes it after the pressed button is gone').toHaveCount(0);
});
