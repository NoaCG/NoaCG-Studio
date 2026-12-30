// covers: {terms,privacy}.html, src/legal.css, src/site-chrome.css, scripts/site-nav.mjs

import { expect, test } from '@playwright/test';

for (const policy of [
  { path: '/terms', title: 'Terms of Use' },
  { path: '/privacy', title: 'Privacy Policy' },
] as const) {
  for (const [label, width, height] of [['desktop', 1366, 768], ['phone', 390, 844]] as const) {
    test(`${policy.title} is public and fits ${label}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const response = await page.goto(policy.path);
      expect(response?.ok()).toBe(true);
      await expect(page.getByRole('heading', { level: 1, name: policy.title })).toBeVisible();
      // The site's top bar and footer (scripts/site-nav.mjs), with this page marked in the footer.
      await expect(page.locator('header.top a.btn-amber')).toHaveAttribute('href', '/app#/new');
      await expect(page.locator('header.top .wordmark')).toHaveAttribute('href', '/');
      await expect(page.locator('footer.site a[aria-current="page"]')).toHaveAttribute('href', policy.path);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    });
  }
}

test('the policies say who provides NoaCG Studio and is responsible for personal data', async ({ page }) => {
  await page.goto('/privacy');
  await expect(page.locator('main')).toContainText('provided by Mirko Ahonen, Finland, who is responsible for the personal data described in this policy.');
  await page.goto('/terms');
  await expect(page.locator('main')).toContainText('These Terms are an agreement between you and Mirko Ahonen.');
});

test('the policies explain managed AI processing accurately', async ({ page }) => {
  await page.goto('/privacy');
  const policy = page.locator('main');
  await expect(policy).toContainText('pass through Vercel AI Gateway to an eligible model provider');
  await expect(policy).toContainText('zero data retention');
  await expect(policy).toContainText('prohibit prompt training');
  await expect(policy).toContainText('provider still receives the request transiently');
  await expect(policy).toContainText('Custom or bring-your-own-key providers');
});

test('the policy explains the improve-NoaCG setting before anything is collected (#3436)', async ({ page }) => {
  await page.goto('/privacy');
  const policy = page.locator('main');
  // Purpose, what is collected, who sees it, retention and how to withdraw (spec AC-1).
  await expect(policy).toContainText('Allow NoaCG to use my data to improve NoaCG');
  await expect(policy).toContainText('It is off until you turn it on.');
  await expect(policy).toContainText("The purpose is to improve NoaCG's agent instructions and graphics.");
  await expect(policy).toContainText('what you asked the agent for, shortened, with that graphic');
  await expect(policy).toContainText('Only those reviewers see your request and graphic, through the service providers in section 5');
  await expect(policy).toContainText('deleted after 12 months');
  await expect(policy).toContainText('Turning it off stops collection at once');
  await expect(page.locator('.legal-updated')).toHaveText('Last updated: December 30, 2026');
  // Sharing one graphic is a choice of its own (AC-6).
  await expect(policy).toContainText('NoaCG then keeps a copy of that graphic as it is at that moment');
  await expect(policy).toContainText('When you stop sharing it in your library, NoaCG\'s copy, your note and reviewer notes about it are deleted at once.');
});

test('the policy discloses the optional ad conversion and private publication measurement', async ({ page }) => {
  await page.goto('/privacy');
  const policy = page.locator('main');
  await expect(policy).toContainText('you can separately allow ad measurement');
  await expect(policy).toContainText('No customer email, account identifier, IP address, user agent or production content is included');
  await expect(policy).toContainText('first publish a hosted production within 14 days');
  await expect(policy).toContainText('Ad measurement is optional and separate from product analytics');
  await expect(policy).toContainText('withdraw it under Settings / Privacy');
});

test('the landing page links both public policies', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms');
  await expect(page.getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy');
});

test('the policies say what happens to a request for graphics', async ({ page }) => {
  await page.goto('/privacy');
  const policy = page.locator('main');
  await expect(policy.getByRole('heading', { name: 'Graphics you request' })).toBeVisible();
  // Who reads it, what the agent never gets, where results go, retention and how to cancel.
  await expect(policy).toContainText('People at NoaCG read the requests to choose what to make and to learn which graphics people need.');
  await expect(policy).toContainText('Your answers, name, email address and account are not given to the agent.');
  await expect(policy).toContainText('Anthropic, whose AI makes graphics for Community packs. It does not receive your request.');
  await expect(policy).toContainText('A request for graphics is deleted 90 days after NoaCG answers it');
  await expect(policy).toContainText("You can cancel a request for graphics from the studio's first page until NoaCG starts on it.");
  await page.goto('/terms');
  await expect(page.locator('main')).toContainText('use your answers to decide what to make, to make it and to improve NoaCG');
  await expect(page.locator('main')).toContainText('NoaCG publishes good results in Community packs under the Creative Commons Attribution 4.0 licence (CC BY 4.0)');
});

test('the policy says what NoaCG may do in Google Drive, and when it forgets the permission', async ({ page }) => {
  await page.goto('/privacy');
  const policy = page.locator('main');
  await expect(policy).toContainText('NoaCG cannot see your other files');
  await expect(policy).toContainText('NoaCG forgets it when the Sheet is connected, or when you close the card or leave the page.');
  await expect(policy).toContainText('and Google Drive, when you make a Google Sheet with NoaCG.');
});
