// covers: src/backend/events.ts, src/components/AnalyticsConsentBanner.tsx, api/events.ts, api/_lib/funnelEvents.ts
// covers: src/backend/adMeasurement.ts, src/adMeasurementLanding.ts, api/_lib/adConversions.ts, src/components/AdMeasurementSetting.tsx
// covers: supabase/migrations/0160_ad_click_conversions.sql, supabase/migrations/0161_ad_first_publication.sql

import { expect, test, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomBytes, randomUUID } from 'node:crypto';
import { mintAccount, haveServiceKey, serviceRoleKey, SUPABASE_URL } from './_helpers';

const configured = Boolean(process.env.VITE_SUPABASE_URL && process.env.VITE_SUPABASE_ANON_KEY);

async function analyticsStorage(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => Object.fromEntries(
    Object.entries(localStorage).filter(([key]) =>
      key.startsWith('noacg.funnel') || key.startsWith('noacg.analytics'),
    ),
  ));
}

test.beforeEach(async ({ page }) => {
  test.skip(!configured, 'Configured backend variables are required.');
  await page.route('**/api/events', (route) => route.fulfill({ status: 204 }));
  await page.route('https://example.supabase.co/**', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: '{}',
  }));
});

test('analytics remains empty until acceptance and withdrawal erases local and server history', async ({ page }) => {
  const bodies: Array<Record<string, unknown>> = [];
  await page.unroute('**/api/events');
  await page.route('**/api/events', async (route) => {
    bodies.push(JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>);
    await route.fulfill({ status: 204 });
  });

  await page.goto('/app?utm_source=should-not-be-collected');
  await expect(page.getByTestId('analytics-consent')).toBeVisible();
  expect(bodies).toEqual([]);
  expect(await analyticsStorage(page)).toEqual({});

  await page.getByTestId('analytics-consent').getByRole('button', { name: 'Allow' }).click();
  await expect(page.getByTestId('analytics-consent')).toHaveCount(0);
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0]?.event).toBe('visit');
  expect(bodies[0]?.visitorId).toMatch(/^[0-9a-f-]{36}$/);
  expect(bodies[0]).not.toHaveProperty('source');
  expect(bodies[0]).not.toHaveProperty('referrerHost');
  expect(await analyticsStorage(page)).toMatchObject({
    'noacg.analytics.consent': 'accepted-v1',
  });

  await page.getByTestId('creation-wizard').locator('.gallery-close').click();
  await page.getByTestId('home-settings').click();
  await page.getByTestId('settings-nav-privacy').click();
  const toggle = page.getByTestId('analytics-toggle');
  await expect(toggle).toBeChecked();
  await toggle.uncheck();

  await expect.poll(() => bodies.some((body) => body.action === 'withdraw')).toBe(true);
  expect(await analyticsStorage(page)).toEqual({ 'noacg.analytics.consent': 'declined-v1' });

  await page.reload();
  await expect(page.getByTestId('analytics-consent')).toHaveCount(0);
  expect(bodies.filter((body) => body.event === 'visit')).toHaveLength(1);
});

test('declining sends nothing and the phone prompt stays fully reachable', async ({ page }) => {
  const bodies: Array<Record<string, unknown>> = [];
  await page.unroute('**/api/events');
  await page.route('**/api/events', async (route) => {
    bodies.push(JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>);
    await route.fulfill({ status: 204 });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/app');

  const banner = page.getByTestId('analytics-consent');
  await expect(banner).toBeVisible();
  const box = await banner.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  expect(box!.y + box!.height).toBeLessThanOrEqual(844);
  await expect(banner.getByRole('button', { name: 'No thanks' })).toBeVisible();
  await expect(banner.getByRole('button', { name: 'Allow' })).toBeVisible();

  await banner.getByRole('button', { name: 'No thanks' }).click();
  expect(bodies).toEqual([]);
  expect(await analyticsStorage(page)).toEqual({ 'noacg.analytics.consent': 'declined-v1' });

  await page.getByTestId('creation-wizard').locator('.gallery-close').click();
  await page.getByTestId('home-settings').click();
  await page.getByTestId('settings-nav-privacy').click();
  const contentBox = await page.locator('.settings-content').boundingBox();
  expect(contentBox).not.toBeNull();
  expect(contentBox!.width).toBeGreaterThanOrEqual(350);
  await expect(page.locator("[data-section='privacy'] .dlg-caption")).toBeVisible();
  await expect(page.getByTestId('analytics-toggle')).not.toBeChecked();
});

test('Global Privacy Control overrides the prompt and any collection', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'globalPrivacyControl', { configurable: true, value: true });
  });
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/events')) requests.push(request.url());
  });
  await page.goto('/app');
  await expect(page.getByTestId('analytics-consent')).toHaveCount(0);
  expect(requests).toEqual([]);
  expect(await analyticsStorage(page)).toEqual({});
});

test('ad consent on a tagged landing page is separate and preserves the opaque click', async ({ page, baseURL }) => {
  const requests: Record<string, unknown>[] = [];
  // Serve the production origin from the configured local server. No request goes to the live site.
  await page.route('https://noacg.studio/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/events') {
      requests.push(JSON.parse(route.request().postData() ?? '{}'));
      return route.fulfill({ status: 204, headers: { 'x-noacg-ad-consent': requests.at(-1)?.action === 'ad-withdraw' ? 'removed' : 'accepted' } });
    }
    const response = await route.fetch({ url: new URL(url.pathname + url.search, baseURL).href });
    return route.fulfill({ response });
  });
  const landing = 'https://noacg.studio/obs-scoreboard';
  const click = 'OpP+ref/100%Q=';
  await page.goto(`${landing}?oppref=${encodeURIComponent(click)}&keep=1`);
  const notice = page.getByRole('complementary', { name: 'Optional ad measurement' });
  await expect(notice).toBeVisible();
  expect(requests).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('noacg.ad-measurement.v1'))).toBeNull();
  await notice.getByRole('button', { name: 'No thanks' }).click();
  await expect(notice).toHaveCount(0);
  expect(requests).toEqual([]);
  expect(new URL(page.url()).searchParams.get('keep')).toBe('1');
  expect(new URL(page.url()).searchParams.has('oppref')).toBe(false);

  await page.goto(`${landing}?oppref=${encodeURIComponent(click)}&oppref=another`);
  await expect(notice).toHaveCount(0);
  expect(requests).toEqual([]);
  await page.goto(`${landing}?oppref=${encodeURIComponent(click)}&utm_campaign=obs-scoreboard&utm_content=basketball`);
  await notice.getByRole('button', { name: 'Allow' }).click();
  await expect(notice).toHaveCount(0);
  expect(requests).toEqual([{ action: 'ad-consent', oppref: click, campaign: 'obs-scoreboard', ad: 'basketball' }]);
  const preference = await page.evaluate(() => localStorage.getItem('noacg.ad-measurement.v1'));
  expect(Number(preference)).toBeGreaterThan(Date.now());
  expect(preference).not.toContain(click);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'globalPrivacyControl', { configurable: true, value: true });
  });
  await page.goto(`${landing}?oppref=third-ad`);
  await expect(notice).toHaveCount(0);
  await expect.poll(() => requests.at(-1)?.action).toBe('ad-withdraw');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('noacg.ad-measurement.v1'))).toBeNull();
});

test('an opted-in click claims only a new verified account and counts a persisted first publication once', async () => {
  test.skip(!haveServiceKey || !SUPABASE_URL, 'Requires the configured test stack service role.');
  const admin = createClient(SUPABASE_URL, serviceRoleKey(), { auth: { persistSession: false } });
  const unique = randomUUID();
  const tokens = [randomBytes(32).toString('hex'), randomBytes(32).toString('hex'), randomBytes(32).toString('hex')];
  const accounts: string[] = [];
  const claim = async (token: string, user: string) => {
    const result = await admin.rpc('ad_claim_registration', { p_token_hash: token, p_user_id: user });
    expect(result.error).toBeNull();
    return result.data;
  };
  try {
    const old = await mintAccount(admin, `old-ad-${unique}@example.com`, 'Test-password-123!');
    accounts.push(old);
    const inserted = await admin.from('ad_click_conversions').insert(tokens.map((token, index) => ({
      token_hash: token, oppref: `fake-click-${index}`,
      ...(index === 2 ? { expires_at: '2000-01-01T00:00:00Z' } : {}),
    })), { defaultToNull: false });
    expect(inserted.error).toBeNull();
    expect(await claim(tokens[0], old)).toEqual([]);
    const pending = await admin.auth.admin.createUser({ email: `pending-ad-${unique}@example.com`, password: 'Test-password-123!', email_confirm: false });
    expect(pending.error).toBeNull();
    accounts.push(pending.data.user!.id);
    expect(await claim(tokens[0], pending.data.user!.id)).toEqual([]);
    const user = await mintAccount(admin, `new-ad-${unique}@example.com`, 'Test-password-123!');
    accounts.push(user);
    expect(await claim(tokens[2], user)).toEqual([]);
    const first = await claim(tokens[0], user);
    expect(first).toHaveLength(1);
    expect(first[0].oppref).toBe('fake-click-0');
    expect(await claim(tokens[0], user)).toEqual(first);
    expect(await claim(tokens[1], user)).toEqual([]);

    const show = randomUUID();
    const output = { v: 1, graphics: [{ key: 'G' }], cues: [] };
    const published = await admin.from('control_shows').insert({ id: show, owner_id: user, title: 'Ad conversion test', output });
    expect(published.error).toBeNull();
    const milestone = async () => {
      const row = await admin.from('ad_click_conversions').select('first_published_at').eq('token_hash', tokens[0]).single();
      expect(row.error).toBeNull();
      return row.data!.first_published_at;
    };
    const firstPublished = await milestone();
    expect(firstPublished).toBeTruthy();
    expect((await admin.from('control_shows').delete().eq('id', show)).error).toBeNull();
    expect((await admin.from('control_shows').insert({ id: show, owner_id: user, title: 'Ad conversion republish', output })).error).toBeNull();
    expect(await milestone()).toBe(firstPublished);
    const report = await admin.rpc('ad_conversion_report');
    expect(report.error).toBeNull();
    expect(report.data[0]).toHaveProperty('first_publications');
    expect(report.data[0]).not.toHaveProperty('oppref');
    expect(report.data[0]).not.toHaveProperty('user_id');
  } finally {
    await admin.from('ad_click_conversions').delete().in('token_hash', tokens);
    for (const id of accounts) await admin.auth.admin.deleteUser(id);
  }
});
