// runs on: dev server - swaps src/backend/config.ts over the network so the consent notice renders
// covers: src/backend/events.ts, api/{events.ts,_lib/funnelEvents*}
// covers: src/components/{AnalyticsConsentBanner,SettingsDialog}.tsx
// covers: src/styles/{base,template-gallery,wizard-and-dialogs,app-shell,mobile}.css
// covers: supabase/migrations/0037_funnel_opt_in_retention.sql
// focus

import { expect, test, type Page } from '@playwright/test';
import { pickDesign } from './_browse';

test('offline builds have no analytics prompt, storage, or Settings surface', async ({ page }) => {
  const eventRequests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/events')) eventRequests.push(request.url());
  });

  await page.goto('/app');
  await expect(page.getByTestId('analytics-consent')).toHaveCount(0);
  expect(eventRequests).toEqual([]);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) =>
    key.startsWith('noacg.funnel') || key.startsWith('noacg.analytics'),
  ))).toEqual([]);

  await page.getByTestId('creation-wizard').locator('.gallery-close').click();
  await page.getByTestId('home-settings').click();
  await expect(page.getByTestId('settings-nav-privacy')).toHaveCount(0);
  await expect(page.getByTestId('analytics-toggle')).toHaveCount(0);
});

/** A configured build with nobody signed in, so the consent notice shows as on a first visit. */
async function configured(page: Page) {
  await page.route('**/src/backend/config.ts*', (route) => route.fulfill({ contentType: 'text/javascript', body: "export function loadBackendConfig(){return {url:'https://cloudmock.invalid',anonKey:'test-public-key'}};export function isBackendConfigured(){return true}" }));
  await page.route('https://cloudmock.invalid/**', (route) => route.fulfill({ status: 401, contentType: 'application/json', body: '{}' }));
  await page.route('**/api/**', (route) => route.fulfill({ status: 404, contentType: 'application/json', body: '{}' }));
}

// #782 (owner, 2026-12-14): on a full-screen page the notice docks at the top and never covers
// Next or the footer. The wizard's walk at a laptop and a phone size, up to a step with Next.
for (const size of [{ width: 1366, height: 768 }, { width: 390, height: 844 }]) {
  test(`the consent notice docks at the top of the full-screen wizard, clear of Next and the footer (${size.width}x${size.height})`, async ({ page }) => {
    await configured(page);
    await page.setViewportSize(size);
    await page.goto('/app');
    const consent = page.getByTestId('analytics-consent');
    await expect(consent).toBeVisible();
    await expect(page.getByTestId('creation-wizard')).toBeVisible();
    await page.locator('[data-entry="template"]').click();
    await pickDesign(page, 'Hairline');
    const next = page.getByRole('button', { name: 'Next →' });
    await expect(next).toBeVisible();

    const bar = (await consent.boundingBox())!;
    expect(bar.y, 'docked at the top').toBe(0);
    expect(bar.width).toBeCloseTo(size.width, 0);
    const wizard = (await page.getByTestId('creation-wizard').boundingBox())!;
    expect(wizard.y, 'the wizard starts below the notice').toBeGreaterThanOrEqual(bar.y + bar.height - 1);
    const footer = (await page.locator('.wz-footer').boundingBox())!;
    expect(footer.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
    expect(footer.y + footer.height, 'the footer is inside the viewport').toBeLessThanOrEqual(size.height + 1);
    // What the pointer finds at Next is Next.
    const box = (await next.boundingBox())!;
    const hit = await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.wz-footer'), [box.x + box.width / 2, box.y + box.height / 2]);
    expect(hit, 'Next is not covered').toBe(true);
    await next.click();

    // Decided: the notice goes and gives its space back.
    await consent.getByRole('button', { name: 'No thanks' }).click();
    await expect(consent).toHaveCount(0);
    await expect.poll(async () => (await page.getByTestId('creation-wizard').boundingBox())!.y).toBe(0);
  });
}
