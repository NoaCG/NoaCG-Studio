// covers: src/components/wizard/steps/{RequestRow,RequestStep,RequestList}.tsx, src/community/requests.ts, supabase/migrations/{0196_pack_requests,0202_pack_request_wish_list}.sql
//
// REQUEST GRAPHICS (docs/work-specs/pack-requests/spec.md): closed, an ordinary account is offered
// nothing and the server refuses a send. An admin opens it; the user says what they need,
// takes the request back, sends again, and the server refuses a third in the week. The admin
// declines one and answers the other with a live pack, which the user's row then opens.
// Needs the service_role key to mint the two accounts and grant the admin role.

import { test, expect, type Page } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { mintAccount, signInOnHome, haveServiceKey, ownBackendUrl, serviceRoleKey, SUPABASE_URL } from './_helpers';

const ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY ?? '';
const canRun = Boolean(haveServiceKey && SUPABASE_URL);
const ADMIN_EMAIL = 'e2e-request-admin@example.test';
const USER_EMAIL = 'e2e-request-user@example.test';
const PASSWORD = 'e2e-pack-requests-pw-1';
const PACK = `E2E requested ${Date.now()}`;
const ASK = 'A tournament bracket with eight teams, and a scoreboard with a clock.';
/** Frames for a person to look at, off by default: `NOACG_SHOTS=<dir>` writes them. */
const SHOTS = process.env.NOACG_SHOTS ?? '';

const row = (page: Page) => page.getByTestId('wz-request');

async function openEntry(page: Page): Promise<void> {
  // In through Home, so the wizard mounts afresh and the row reads the server again. Never a
  // reload: each one fetches the whole unbundled app, and a dozen of them were most of this test.
  await page.goto('/app#/home');
  await expect(page.getByTestId('home-page')).toBeVisible();
  await page.goto('/app#/new');
  await expect(page.locator('[data-entry="video"]')).toBeVisible();
  const consent = page.getByTestId('analytics-consent');
  if (await consent.isVisible()) await consent.getByRole('button', { name: 'No thanks' }).click();
}

async function openShelf(page: Page): Promise<void> {
  await openEntry(page);
  await page.locator('[data-entry="template"]').click();
  await page.getByTestId('wz-buildmode').locator('[data-build-mode="community"]').click();
  await expect(page.getByTestId('community-packs')).toBeVisible();
}

async function fill(page: Page, content: string): Promise<void> {
  await row(page).getByRole('button', { name: 'Request graphics' }).click();
  const form = page.getByTestId('request-form');
  await form.getByLabel('What is the show?').fill('A weekly floorball stream from a school gym.');
  await form.getByLabel('Which graphics do you need').fill(content);
  await form.getByLabel('How should they look?').fill('Dark blue and white, simple, easy to read on a phone.');
  await expect(form.getByRole('button', { name: 'Send request' })).toBeDisabled();
  await form.getByLabel('I understand that the finished graphics are public.').check();
}

test.describe('request graphics (configured)', () => {
  test.skip(!canRun, 'set VITE_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY to run the request loop');
  test.use({ viewport: { width: 1366, height: 768 } });

  let admin: SupabaseClient;
  const ids: string[] = [];

  test.beforeAll(async () => {
    admin = createClient(SUPABASE_URL, serviceRoleKey(), { auth: { persistSession: false } });
    ids.push(await mintAccount(admin, ADMIN_EMAIL, PASSWORD), await mintAccount(admin, USER_EMAIL, PASSWORD));
    await admin.from('pack_requests').delete().in('user_id', ids);
    const { error } = await admin.from('moderators').upsert({ user_id: ids[0], note: 'e2e pack requests' });
    if (error) throw new Error(error.message);
  });

  test.afterAll(async () => {
    if (!admin) return;
    await admin.from('pack_request_settings').update({ is_open: false, started: 0 }).eq('singleton', true);
    await admin.from('community_packs').delete().in('author_id', ids);
    await admin.from('moderators').delete().in('user_id', ids);
    for (const id of ids) await admin.auth.admin.deleteUser(id);
  });

  test('a user asks, takes it back, asks again, and the admin answers with a pack', async ({ page, browser }) => {
    const user = createClient(ownBackendUrl(), ANON_KEY, { auth: { persistSession: false } });
    await user.auth.signInWithPassword({ email: USER_EMAIL, password: PASSWORD });
    const ask = { p_show: 'A show', p_kinds: ['quiz'], p_content: 'Names', p_look: 'Blue' };

    // OFF: nothing on the first page, and the server refuses a send that skips it.
    await signInOnHome(page, USER_EMAIL, PASSWORD);
    const state = page.waitForResponse('**/rpc/pack_request_state');
    await openEntry(page);
    expect(await (await state).json()).toEqual({ refusal: 'closed', request: null });
    await expect(row(page)).toHaveCount(0);
    expect((await user.rpc('pack_request_send', ask)).error?.message).toBe('Requests are closed right now.');
    expect((await user.rpc('pack_request_open', { p_open: true })).error?.message).toContain('Only a NoaCG admin');

    // An admin sees the form while it is off, and turns it on.
    const desk = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    await signInOnHome(desk, ADMIN_EMAIL, PASSWORD);
    await openEntry(desk);
    await expect(row(desk)).toBeVisible();
    await openShelf(desk);
    const list = desk.getByTestId('pack-requests');
    await list.getByLabel('Open to users').click();
    await expect(list.getByLabel('Open to users')).toBeChecked();
    // Ten started ended the first trial. The wish list goes on.
    await admin.from('pack_request_settings').update({ started: 10 }).eq('singleton', true);

    // Signed out, the row is there and asks for an account.
    const visitor = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    await openEntry(visitor);
    await row(visitor).getByRole('button', { name: 'Request graphics' }).click();
    await expect(visitor.getByText('Sign in to request graphics.')).toBeVisible();

    // The first page still fits a short laptop with the row on it.
    await openEntry(page);
    await expect(row(page)).toContainText('Need something we don’t have?');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/request-row.png` });
    expect(await page.locator('.wz-step').evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);

    // SEND: links are refused where they are typed; the form returns to the first page.
    await fill(page, 'See https://example.com');
    await expect(page.getByRole('alert')).toHaveText('Leave out links. Describe it in words.');
    await expect(page.getByRole('button', { name: 'Send request' })).toBeDisabled();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/request-form.png`, fullPage: true });
    await page.getByLabel('Which graphics do you need').fill(ASK);
    await page.getByRole('button', { name: 'Send request' }).click();
    await expect(row(page)).toContainText('Sent. We read every request');
    expect((await user.rpc('pack_request_send', ask)).error?.message).toBe('You already have an open request.');

    // CANCEL deletes the answers at once, and still counts towards the two a week.
    await row(page).getByRole('button', { name: 'Cancel request' }).click();
    await expect(row(page)).toContainText('Need something we don’t have?');
    const { data: kept } = await admin.from('pack_requests').select('state, show_about, kinds, content, look').eq('user_id', ids[1]);
    expect(kept).toEqual([{ state: 'cancelled', show_about: null, kinds: null, content: null, look: null }]);
    await fill(page, ASK);
    await page.getByRole('button', { name: 'Send request' }).click();
    await expect(row(page)).toContainText('Sent.');

    // DECLINE: the reason picked is the sentence the user reads.
    await openShelf(desk);
    const waiting = list.locator('[data-pack-request="waiting"]');
    await expect(waiting).toContainText(ASK);
    if (SHOTS) await desk.screenshot({ path: `${SHOTS}/request-list.png` });
    await waiting.getByRole('button', { name: 'Decline' }).click();
    await waiting.getByLabel('Why').selectOption('own_brand');
    await waiting.getByRole('button', { name: 'Decline' }).click();
    await expect(list.locator('[data-pack-request="declined"]').getByRole('link', { name: 'Write the email' }))
      .toHaveAttribute('href', /^mailto:e2e-request-user%40example\.test\?subject=.*needs%20your%20own%20logo/);
    await openEntry(page);
    await expect(row(page)).toContainText('This needs your own logo or brand');
    await expect(row(page).getByRole('button')).toHaveCount(0);
    expect((await user.rpc('pack_request_send', ask)).error?.message).toContain('two requests this week');

    // Eight days later there is room for another, and this one is made.
    const { error: aged } = await admin.from('pack_requests')
      .update({ sent_at: new Date(Date.now() - 8 * 86_400_000).toISOString() }).eq('user_id', ids[1]);
    expect(aged).toBeNull();
    await openEntry(page);
    await row(page).getByRole('button', { name: 'New request' }).click();
    await expect(page.getByTestId('request-form')).toBeVisible();
    await page.getByRole('button', { name: '← Back' }).click();
    expect((await user.rpc('pack_request_send', ask)).error).toBeNull();
    const { error: shelved } = await admin.from('community_packs').insert({
      author_id: ids[0], author_name: 'NoaCG', name: PACK, description: 'A quiz board', graphics: 1, state: 'live',
      decided_at: new Date().toISOString(), pack: { format: 'noacg-pack', version: 1, name: PACK, graphics: [] },
    });
    expect(shelved).toBeNull();
    await openShelf(desk);
    await waiting.getByRole('button', { name: 'Start' }).click();
    const started = list.locator('[data-pack-request="started"]');
    await expect(started.getByRole('button', { name: 'Mark ready' })).toBeVisible();
    await expect(list).toContainText('0 waiting');
    await openEntry(page);
    await expect(row(page)).toContainText('We picked your request and are making it.');
    await expect(row(page).getByRole('button')).toHaveCount(0);

    // READY needs a pack on the shelf, and the user's row opens the shelf on it.
    await started.getByRole('button', { name: 'Mark ready' }).click();
    await started.getByLabel('Which pack').selectOption({ label: PACK });
    await started.getByRole('button', { name: 'Mark ready' }).click();
    await expect(list.locator('[data-pack-request="ready"]')).toContainText(PACK);
    await openEntry(page);
    await expect(row(page)).toContainText('Ready. We made it as a community pack.');
    await row(page).getByRole('button', { name: 'Show me' }).click();
    await expect(page.locator('.wz-community-card')).toHaveCount(1);
    await expect(page.locator('.wz-community-card')).toContainText(PACK);
    // An ordinary account has no list.
    await expect(page.getByTestId('pack-requests')).toHaveCount(0);
    expect((await user.rpc('pack_request_list')).data).toBeNull();
  });
});
