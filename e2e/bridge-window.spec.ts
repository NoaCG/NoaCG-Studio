// covers: src/components/{BridgeWindow,BridgePairPage}.tsx, src/control/{bridgeWindow,localNetwork,playoutLink}.ts
//
// SAFARI'S SMALL WINDOW TO NOACG BRIDGE (docs/BRIDGE.md §1e, issue #5250), in a browser's own two windows: the
// real Bridge on a free port, the page on a public https address, and a page that is told it is Safari.
// scripts/bridge-window.test.mjs holds each failure of a single request; safari.yml walks a real Safari.
// Nothing under cli/ selects a spec by itself, so this one stays in the focus set.
// focus

import { test as base, expect, type BrowserContext, type Page } from '@playwright/test';
import type { AddressInfo } from 'node:net';
import { casparcgAdapter } from '../cli/src/playout/adapters/casparcg.ts';
import { createBridgeServer } from '../cli/src/playout/server.ts';
import { PairingCodes } from '../cli/src/playout/token.ts';
import { fakeCasparServer } from '../cli/test/_fakeCasparServer.mjs';

const SITE = 'https://studio.example';
const OTHER = 'https://other.example';
const TOKEN = 'e2e-window-token';

interface Rig { bridge: string; port: number; pairings: PairingCodes; caspar: Awaited<ReturnType<typeof fakeCasparServer>> }

/** A public https address that serves this build. */
async function serve(context: BrowserContext, site: string, baseURL: string): Promise<void> {
  await context.route(`${site}/**`, async (route) => {
    const asked = new URL(route.request().url());
    await route.fulfill({ response: await route.fetch({ url: `${baseURL}${asked.pathname}${asked.search}` }) });
  });
}

const test = base.extend<{ rig: Rig }>({
  rig: async ({ context, baseURL }, provide) => {
    const caspar = await fakeCasparServer({});
    const pairings = new PairingCodes();
    const server = createBridgeServer({ token: TOKEN, origins: [SITE], adapters: [casparcgAdapter], version: 'e2e', pairings }, () => {});
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    await serve(context, SITE, baseURL!);
    // Safari knows neither name of the permission.
    await context.addInitScript(() => {
      navigator.permissions.query = () => Promise.reject(new TypeError('not a permission name'));
    });
    await provide({ bridge: `http://127.0.0.1:${port}`, port, pairings, caspar });
    await context.unrouteAll({ behavior: 'ignoreErrors' });
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await caspar.close();
  },
});
test.use({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15' });

const link = (rig: Rig, site = SITE) => `${site}/app?bridge=${rig.port}&code=${rig.pairings.mint().code}&window=1`;

/** Press what opens the small window, and hand back the window. */
async function opening(page: Page, testId: string): Promise<Page> {
  const [small] = await Promise.all([page.waitForEvent('popup'), page.getByTestId(testId).click()]);
  return small;
}

/** Playout settings, from the page's own address. */
async function openPlayout(page: Page): Promise<void> {
  await page.goto(`${SITE}/app`);
  await page.getByTestId('creation-wizard').locator('.gallery-close').click();
  await page.getByTestId('home-settings').click();
  await expect(page.getByTestId('settings')).toBeVisible();
  await page.getByTestId('settings-nav-playout').click();
  await expect(page.getByTestId('settings-playout')).toBeVisible();
}

test('Safari pairs through the small window, keeps it over a reload, and opens it again after it was closed', async ({ page, rig }) => {
  await page.goto(link(rig));
  await expect(page.getByTestId('bridge-pair-line')).toContainText('Safari opens a small window');
  const small = await opening(page, 'bridge-pair-connect');
  await expect(small.getByRole('status')).toContainText('Connected to studio.example');
  await expect(page.getByTestId('bridge-pair-done')).toBeVisible();
  // A press that reaches the server behind the Bridge.
  if (!(await page.getByTestId('bridge-connect-port').isVisible())) await page.getByTestId('bridge-elsewhere').click();
  await page.getByTestId('bridge-connect-host').fill('127.0.0.1');
  await page.getByTestId('bridge-connect-port').fill(String(rig.caspar.port));
  await page.getByTestId('bridge-connect').click();
  await expect(page.getByTestId('bridge-connected')).toBeVisible();

  // The page is loaded again: the same window, and no press.
  await openPlayout(page);
  await expect(page.getByTestId('bridge-window')).toHaveCount(0);
  await page.getByTestId('playout-test').click();
  await expect(page.getByTestId('playout-result')).toHaveAttribute('data-state', 'ok');
  expect(small.isClosed()).toBe(false);

  // Closed by hand: said where it is needed, and one press brings it back.
  await small.close();
  await expect(page.getByTestId('bridge-window')).toBeVisible();
  await page.getByTestId('playout-test').click();
  await expect(page.getByTestId('playout-result')).toHaveAttribute('data-state', 'permission');
  await opening(page, 'bridge-window-open');
  await expect(page.getByTestId('bridge-window')).toHaveCount(0);
  await page.getByTestId('playout-test').click();
  await expect(page.getByTestId('playout-result')).toHaveAttribute('data-state', 'ok');
});

test('a blocked window is said as that, and the next press pairs', async ({ page, rig }) => {
  await page.goto(link(rig));
  await page.evaluate(() => {
    const real = window.open;
    window.open = () => { window.open = real; return null; };
  });
  await page.getByTestId('bridge-pair-connect').click();
  await expect(page.getByTestId('bridge-pair-error')).toContainText('Allow pop-ups for studio.example');
  await opening(page, 'bridge-pair-connect');
  await expect(page.getByTestId('bridge-pair-done')).toBeVisible();
});

test('the small window answers no page this Bridge was not started for, and closes after its page', async ({ page, context, rig, baseURL }) => {
  await serve(context, OTHER, baseURL!);
  await page.goto(link(rig, OTHER));
  const small = await opening(page, 'bridge-pair-connect');
  await expect(small.getByRole('status')).toContainText('Connecting to the NoaCG page');
  await expect(page.getByTestId('bridge-pair-error')).toContainText('did not answer in its small window');
  await expect(page.getByTestId('bridge-pair-done')).toHaveCount(0);

  await page.goto(link(rig));
  const mine = await opening(page, 'bridge-pair-connect');
  await expect(page.getByTestId('bridge-pair-done')).toBeVisible();
  const gone = mine.waitForEvent('close');
  await page.close();
  await gone;
});
