// runs on: dev server - swaps src/backend/config.ts over the network, so the step sees a backend and a signed-out visitor
// covers: src/components/wizard/ai/**, src/components/wizard/CreationWizard.tsx, src/components/wizard/shell/**
// covers: src/components/auth/{SignInPrompt,SignInDialog}.tsx, src/backend/{auth,accountLibrary}.ts
//
// AC-5's account half (docs/work-specs/describe-to-on-air/spec.md, #3162). e2e/ai.spec.ts runs on
// the offline build, where nobody is ever signed out, so this spec gives the dev server a mocked
// backend (the e2e/sync-dot.spec.ts pattern): the account need is on screen before typing, and a
// brief typed signed out is back in the box after the sign-in's reload.
import { test, expect, type Page } from '@playwright/test';
import { chooseNoacgAgent } from './_ai-step';

const ACCOUNT = '00000000-0000-4000-8000-0000000000a5';
const USER = { id: ACCOUNT, aud: 'authenticated', role: 'authenticated', email: 'brief@example.invalid', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' };
const BRIEF = 'A calm lower third for a chess commentator: name, title and the current move.';

test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }); });

/** A backend with no session in the browser, whose password sign-in answers with one. */
async function signedOutCloud(page: Page) {
  await page.route('**/src/backend/config.ts*', (route) => route.fulfill({ contentType: 'text/javascript', body: "export function loadBackendConfig(){return {url:'https://cloudmock.invalid',anonKey:'test-public-key'}};export function isBackendConfigured(){return true}" }));
  const expires = Math.floor(Date.now() / 1000) + 3600;
  const token = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ sub: ACCOUNT, exp: expires, role: 'authenticated' })).toString('base64url')}.test`;
  const session = { access_token: token, refresh_token: 'test-refresh', expires_in: 3600, expires_at: expires, token_type: 'bearer', user: USER };
  const signIns: string[] = [];
  await page.route('https://cloudmock.invalid/**', async (route) => {
    const url = new URL(route.request().url());
    const respond = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => {});
    if (url.pathname === '/auth/v1/token') {
      signIns.push(url.searchParams.get('grant_type') ?? '');
      return respond(session);
    }
    if (url.pathname === '/auth/v1/user') return respond(USER);
    return respond([]);
  });
  return signIns;
}

test('signed out, the box still comes first, says it needs a free account, and keeps the brief through the sign-in', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const signIns = await signedOutCloud(page);
  await page.goto('/app');
  await expect(page.locator('.wz-modal')).toBeVisible();
  await page.locator('[data-entry="ai"]').click();
  // The coding-agent card stays the first screen; no account is asked for there.
  await expect(page.getByTestId('ai-agent-route')).toBeVisible();
  await expect(page.getByTestId('signin-prompt')).toHaveCount(0);
  await chooseNoacgAgent(page);

  // Before a word is typed: the box is there to type in, and the account need is on screen with it.
  const box = page.locator('.wz-step textarea');
  const prompt = page.getByTestId('signin-prompt');
  await expect(box).toBeEditable();
  await expect(box).toHaveValue('');
  await expect(prompt).toContainText('free NoaCG account');
  await box.scrollIntoViewIfNeeded();
  await expect(box).toBeInViewport();
  await expect(prompt.getByTestId('signin-prompt-signup')).toBeInViewport();
  // The box is the first control after the section head, signed out too.
  const first = await page.evaluate(() => {
    const head = document.querySelector('[data-testid="ai-builtin"]')!;
    const controls = [...document.querySelectorAll('.wz-step :is(button, input, select, textarea, [role="button"])')];
    return controls.find((el) => !head.contains(el) && head.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)?.tagName.toLowerCase() ?? null;
  });
  expect(first).toBe('textarea');
  // The import half stays outside the gate.
  await expect(page.locator('.wz-drop')).toBeVisible();

  await box.fill(BRIEF);
  await prompt.getByTestId('signin-prompt-signin').click();
  await page.locator('#auth-email').fill(USER.email);
  await page.locator('#auth-pass').fill('test-password');
  // Signing in binds the browser to the account's library, which reloads the page.
  await Promise.all([
    page.waitForEvent('load'),
    page.locator('.auth-card .auth-submit').click(),
  ]);
  expect(signIns).toEqual(['password']);

  // Back on Create with AI, the NoaCG agent open, the brief in the box and the cursor in it.
  await expect(page.getByTestId('ai-builtin')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.wz-step textarea')).toHaveValue(BRIEF);
  await expect(page.locator('.wz-step textarea')).toBeFocused();
  await expect(page.getByTestId('signin-prompt')).toHaveCount(0);
  // The note is spent: a later opening starts on the coding-agent card as always.
  expect(await page.evaluate(() => localStorage.getItem('spx-gfx-ai-brief-carry'))).toBeNull();
});
