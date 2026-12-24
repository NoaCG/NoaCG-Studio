// covers: src/backend/auth.ts, src/components/auth/{AuthStatus,SignInDialog,accountCopy,useAuthState}.{ts,tsx}, src/components/SettingsDialog.tsx
// covers: supabase/migrations/0141_usernames.sql, src/backend/username.ts, src/backend/usernameRules.ts, src/components/auth/UsernameItem.tsx
// covers: supabase/migrations/0157_improvement_consent.sql, src/backend/improvementConsent.ts
// covers: supabase/migrations/0175_agent_review_outcomes.sql
// covers: supabase/migrations/0176_agent_review_feedback.sql, supabase/migrations/0177_agent_review_sample.sql, supabase/migrations/0178_graphic_share.sql, src/backend/graphicShare.ts
// covers: supabase/migrations/0155_profile_kind.sql, src/model/accountProfile.ts, src/components/profile/{ProfileSettings,useAccountProfile}.{ts,tsx}, src/components/home/GraphicRow.tsx

import { test, expect, type Page } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  createGraphicInEditor,
  dismissWizard,
  E2E_EMAIL,
  E2E_PASSWORD,
  haveCreds,
  mintAccount,
  haveServiceKey,
  serviceRoleKey,
  settleSync,
  signIn,
  signInAs,
  signInOnHome,
  ownBackendUrl,
  SUPABASE_URL,
  wipeMyGraphics,
} from './_helpers';
import { ANON_KEY } from './_panel';

// Account essentials (docs/GOALS_ARCHIVE.md "Student release" step 9), against the real backend:
// the Settings Account section (email + password change + sign out), the forgot-password
// door, and explicit session recovery: lost sessions must SAY so and never cost local
// work. The offline halves (zero auth UI) are pinned in e2e/auth.spec.ts.

test.describe('account essentials', () => {
  test.skip(!haveCreds, 'needs E2E_EMAIL/E2E_PASSWORD');

  async function openAccountSection(page: Page) {
    await page.keyboard.press('Escape'); // close the wizard if it is covering the topbar
    await page.getByTestId('account-button').click();
    await page.getByTestId('account-menu').getByRole('menuitem', { name: /Settings/ }).click();
    await expect(page.getByTestId('settings')).toBeVisible();
    await expect(page.getByTestId('settings-account')).toBeVisible();
  }

  test('Settings shows the account: email, password change round-trip, sign out', async ({ page }) => {
    await signIn(page);
    await openAccountSection(page);
    await expect(page.getByTestId('account-email')).toContainText('@');

    // Mismatched confirmation never reaches the server.
    await page.getByTestId('account-password').fill('new-password-1');
    await page.getByTestId('account-password-confirm').fill('different');
    await page.getByTestId('account-password-save').click();
    await expect(page.getByTestId('account-note')).toContainText('do not match');

    // The real round-trip: change it, then change it BACK so the shared test account keeps
    // its env credentials. The restore runs in finally — a mid-test failure must not strand
    // the account on the temporary password.
    const temp = `${E2E_PASSWORD}-tmp1`;
    try {
      await page.getByTestId('account-password').fill(temp);
      await page.getByTestId('account-password-confirm').fill(temp);
      await page.getByTestId('account-password-save').click();
      await expect(page.getByTestId('account-note')).toContainText('✓ Password changed', { timeout: 15_000 });
    } finally {
      await page.evaluate(async (original) => {
        const { updatePassword } = await __noacgImport('/src/backend/auth.ts');
        await updatePassword(original);
      }, E2E_PASSWORD);
    }

    // Sign out from the same section closes Settings and drops the session.
    await page.getByTestId('account-sign-out').click();
    await expect(page.getByTestId('settings')).toHaveCount(0);
    // Home and the paused account notice can both offer Sign in during library release.
    // The assertion is about Home; the two-second release fault is recorded in the repair receipt.
    await expect(page.getByTestId('home-page').getByRole('button', { name: 'Sign in', exact: true })).toBeVisible({ timeout: 15_000 });
    // A deliberate sign-out is NOT an expired session — no prompt with the expiry reason.
    await expect(page.locator('.auth-card')).toHaveCount(0);
  });

  test('the sign-in dialog offers the forgot-password path', async ({ page }) => {
    await page.goto('/app');
    await dismissWizard(page);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    // INTERCEPT THE RESET CALL. This used to fire a real reset email at the test account on every
    // run, and Supabase's built-in SMTP allows a couple an hour - so the more the suite was run,
    // the more reliably it failed, with the dialog honestly reporting "email rate limit exceeded"
    // and the spec reading it as a missing confirmation. What belongs to this product is the
    // email-only form and what it says afterwards; whether Supabase agrees to send is theirs.
    await page.route('**/auth/v1/recover*', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }),
    );
    await page.getByTestId('forgot-password').click();
    // Email-only form; sending reports the next step (Supabase answers success either way —
    // no user enumeration — so this fires a real, harmless reset email at the test account).
    await expect(page.locator('#auth-pass')).toHaveCount(0);
    await page.locator('#auth-email').fill(process.env.E2E_EMAIL ?? '');
    await page.locator('.auth-card').getByRole('button', { name: 'Send reset link' }).click();
    await expect(page.locator('.auth-note')).toContainText('Check your email', { timeout: 15_000 });
  });

  test('a lost session offers explicit recovery; local work survives and sync resumes', async ({ page }) => {
    await signIn(page);
    await settleSync(page);
    await wipeMyGraphics(page);
    await createGraphicInEditor(page, 'Lower thirds', 'Hairline');
    await page.getByTestId('save-graphic').click();
    await page.getByTestId('save-name').fill('Survives expiry');
    await page.getByTestId('save-confirm').click();
    await expect(page.getByTestId('save-dialog')).toBeHidden();
    await expect(page.getByTestId('save-status')).toHaveText('Saved');

    // Simulate the session DYING (not the user's Sign out): drop it through the Supabase
    // client directly, bypassing backend/auth.signOut and its deliberate-sign-out flag —
    // exactly what a revoked/expired refresh token looks like to the app.
    await page.evaluate(async () => {
      const { getSupabase } = await __noacgImport('/src/backend/supabase.ts');
      const sb = await getSupabase();
      await sb!.auth.signOut({ scope: 'local' });
    });

    // Account loss raises an actionable notice, never an unsolicited modal.
    const notice = page.getByTestId('account-save-notice');
    await expect(notice).toContainText('Account editing paused', { timeout: 15_000 });
    await expect(notice).toContainText('Sign in again');
    await expect(notice).toContainText('Pending work is preserved');
    await expect(page.locator('.auth-card')).toHaveCount(0);

    // Local work is untouched while signed out.
    const names = await page.evaluate(async () => {
      const { loadGraphics } = await __noacgImport('/src/model/library.ts');
      return loadGraphics().map((g) => g.name);
    });
    expect(names).toContain('Survives expiry');

    // The user's explicit recovery choice resumes sync without losing anything.
    await notice.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.locator('.auth-card')).toBeVisible();
    await expect(page.getByTestId('auth-reason')).toContainText('resume account editing');
    await page.locator('#auth-email').fill(process.env.E2E_EMAIL ?? '');
    await page.locator('#auth-pass').fill(E2E_PASSWORD);
    await page.locator('.auth-card').getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.locator('.auth-card')).toBeHidden({ timeout: 20_000 });
    await expect(notice).toHaveCount(0);
    await page.getByTestId('open-home').click();
    await expect(page.getByTestId('home-page')).toBeVisible();
    await settleSync(page);
    await page.getByTestId('home-nav-graphics').click();
    await expect(page.locator('.lib-row', { hasText: 'Survives expiry' })).toBeVisible();
    const after = await page.evaluate(async () => {
      const { loadGraphics } = await __noacgImport('/src/model/library.ts');
      return loadGraphics().map((g) => g.name);
    });
    expect(after).toContain('Survives expiry');
    await wipeMyGraphics(page);
  });
});

// A USERNAME EACH ACCOUNT CHOOSES (#798, migration 0141). Three throwaway accounts, so the shared
// test account's name and chip stay as other specs expect them. The database half runs as each
// account through the anon key, the way the app does: only the owner writes their row, a name is
// unique ignoring case and keeps to its alphabet, a teammate reads it and a stranger does not.
test.describe('username', () => {
  test.skip(!SUPABASE_URL || !haveServiceKey || !ANON_KEY, 'needs VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY');

  const domain = E2E_EMAIL.split('@')[1] || 'noacg.local';
  const password = 'noacg-e2e-username-pw';
  const emails = { a: `e2e-username-a@${domain}`, b: `e2e-username-b@${domain}`, c: `e2e-username-c@${domain}` };
  // Unique per run, so a leftover from a run that died cannot hold the name.
  const run = Date.now().toString(36).slice(-6);
  const held = `held_${run}`;
  const noSession = { auth: { persistSession: false, autoRefreshToken: false } };
  let admin: SupabaseClient;
  const ids: Record<'a' | 'b' | 'c', string> = { a: '', b: '', c: '' };

  async function as(who: 'a' | 'b' | 'c'): Promise<SupabaseClient> {
    const sb = createClient(ownBackendUrl(), ANON_KEY, noSession);
    const { error } = await sb.auth.signInWithPassword({ email: emails[who], password });
    expect(error, `${who} signs in`).toBeNull();
    return sb;
  }

  test.beforeAll(async () => {
    admin = createClient(SUPABASE_URL, serviceRoleKey(), noSession);
    for (const who of ['a', 'b', 'c'] as const) ids[who] = await mintAccount(admin, emails[who], password);
  });

  test.afterAll(async () => {
    // Deleting an account takes its username and its team rows with it (on delete cascade).
    for (const id of Object.values(ids)) if (id) await admin.auth.admin.deleteUser(id);
  });

  test('the database enforces it: own row only, unique ignoring case, the alphabet, readers', async () => {
    const [a, b, c] = await Promise.all([as('a'), as('b'), as('c')]);

    expect((await a.from('usernames').insert({ user_id: ids.a, username: `Ana_${run}` })).error).toBeNull();
    // Nobody writes another account's row: an insert for someone else is refused, an update or a
    // delete of someone else's row touches nothing.
    expect((await a.from('usernames').insert({ user_id: ids.b, username: `x_${run}` })).error?.code).toBe('42501');
    await b.from('usernames').update({ username: `y_${run}` }).eq('user_id', ids.a);
    await b.from('usernames').delete().eq('user_id', ids.a);
    const own = await admin.from('usernames').select('username').eq('user_id', ids.a).single();
    expect(own.data?.username).toBe(`Ana_${run}`);

    // Unique ignoring case, and only the short alphabet within 3 to 20 characters.
    expect((await b.from('usernames').insert({ user_id: ids.b, username: `ana_${run}` })).error?.code).toBe('23505');
    for (const bad of ['a b', 'ab', 'a'.repeat(21), 'ana@x']) {
      expect((await b.from('usernames').insert({ user_id: ids.b, username: bad })).error?.code, bad).toBe('23514');
    }
    // A case-only change of one's own name is a change, not a clash with itself.
    expect((await a.from('usernames').update({ username: `ANA_${run}` }).eq('user_id', ids.a)).error).toBeNull();

    // Readers: a teammate sees it, a stranger does not, anon is refused outright.
    const team = await a.from('teams').insert({ name: `Usernames ${run}` }).select('id, join_code').single();
    expect(team.error).toBeNull();
    for (const sb of [a, b]) {
      expect((await sb.rpc('team_join', { p_code: team.data!.join_code, p_display_name: 'Member' })).error).toBeNull();
    }
    expect((await b.from('usernames').select('username').eq('user_id', ids.a)).data).toEqual([{ username: `ANA_${run}` }]);
    expect((await c.from('usernames').select('username')).data).toEqual([]);
    const anon = createClient(ownBackendUrl(), ANON_KEY, noSession);
    expect((await anon.from('usernames').select('username')).error?.code).toBe('42501');
    await a.from('teams').delete().eq('id', team.data!.id);
  });

  test('set, change, taken and invalid from the account menu', async ({ page }) => {
    const c = await as('c');
    expect((await c.from('usernames').upsert({ user_id: ids.c, username: held })).error).toBeNull();

    await signInAs(page, emails.a, password);
    await dismissWizard(page);
    const menu = page.getByTestId('account-menu');
    const edit = async (name: string) => {
      if (!(await menu.isVisible())) await page.getByTestId('account-button').click();
      await expect(menu).toBeVisible();
      if (await page.getByTestId('menu-username').isVisible()) await page.getByTestId('menu-username').click();
      await page.getByTestId('username-field').fill(name);
      await page.getByTestId('username-save').click();
    };

    // Set: the menu and the profile button both show it.
    await edit(`First_${run}`);
    await expect(page.getByTestId('menu-username')).toContainText(`First_${run}`);
    await expect(page.getByTestId('auth-state')).toHaveText(`First_${run}`);

    // Taken, in another spelling: the server refuses it, in plain words.
    await edit(held.toUpperCase());
    await expect(page.getByTestId('username-error')).toHaveText('That name is taken.');

    // Invalid: refused in the same place.
    await edit('no spaces');
    await expect(page.getByTestId('username-error')).toContainText('3 to 20 letters, digits or _');

    // Change: it holds across a reload, because the server has it. The reload is of Home, as
    // signInOnHome loads it: a signed-in load there opens no wizard, so there is nothing to dismiss.
    // (A hash-only goto would not reload the page, so the reload is explicit.)
    await edit(`Second_${run}`);
    await expect(page.getByTestId('menu-username')).toContainText(`Second_${run}`);
    await page.goto('/app#/home');
    await page.reload();
    await expect(page.getByTestId('home-page')).toBeVisible();
    await expect(page.getByTestId('auth-state')).toHaveText(`Second_${run}`);
  });
});

// "Allow NoaCG to use my data to improve NoaCG" (#3436, AC-1 of
// docs/work-specs/consent-and-review/spec.md): an account setting under Settings, Privacy, off until
// turned on, the same in every browser the account signs in to, with each change recorded by the
// server with its time. The database half proves a client can neither forge nor rewrite that record.
test.describe('improve-NoaCG setting', () => {
  test.skip(!SUPABASE_URL || !haveServiceKey || !ANON_KEY, 'needs VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY');

  const domain = E2E_EMAIL.split('@')[1] || 'noacg.local';
  const password = 'noacg-e2e-improve-pw';
  const emails = { a: `e2e-improve-a@${domain}`, b: `e2e-improve-b@${domain}` };
  const noSession = { auth: { persistSession: false, autoRefreshToken: false } };
  let admin: SupabaseClient;
  const ids: Record<'a' | 'b', string> = { a: '', b: '' };

  test.beforeAll(async () => {
    admin = createClient(SUPABASE_URL, serviceRoleKey(), noSession);
    for (const who of ['a', 'b'] as const) ids[who] = await mintAccount(admin, emails[who], password);
  });

  test.afterAll(async () => {
    // The record leaves with the account (on delete cascade).
    for (const id of Object.values(ids)) if (id) await admin.auth.admin.deleteUser(id);
  });

  async function openPrivacy(page: Page) {
    await page.keyboard.press('Escape');
    await page.getByTestId('account-button').click();
    await page.getByTestId('account-menu').getByRole('menuitem', { name: /Settings/ }).click();
    await page.getByTestId('settings-nav-privacy').click();
  }

  test('the database keeps a record the account cannot forge or rewrite', async () => {
    const b = createClient(ownBackendUrl(), ANON_KEY, noSession);
    expect((await b.auth.signInWithPassword({ email: emails.b, password })).error).toBeNull();

    const on = await b.from('improvement_consent').insert({ allowed: true }).select('user_id, allowed, changed_at').single();
    expect(on.error).toBeNull();
    expect(on.data?.user_id).toBe(ids.b);
    // Only `allowed` may be sent: naming another account or dating a change is refused.
    expect((await b.from('improvement_consent').insert({ allowed: true, user_id: ids.a })).error?.code).toBe('42501');
    expect((await b.from('improvement_consent').insert({ allowed: true, changed_at: '2020-01-01T00:00:00Z' })).error?.code).toBe('42501');
    // No change can be rewritten or removed by a client.
    expect((await b.from('improvement_consent').update({ allowed: false }).eq('user_id', ids.b)).error?.code).toBe('42501');
    expect((await b.from('improvement_consent').delete().eq('user_id', ids.b)).error?.code).toBe('42501');
    // A stranger and anon see nothing of it; the value is for the service key only.
    const a = createClient(ownBackendUrl(), ANON_KEY, noSession);
    expect((await a.auth.signInWithPassword({ email: emails.a, password })).error).toBeNull();
    expect((await a.from('improvement_consent').select('allowed').eq('user_id', ids.b)).data).toEqual([]);
    expect((await a.rpc('improvement_consent_on', { p_user: ids.b })).error).not.toBeNull();
    const anon = createClient(ownBackendUrl(), ANON_KEY, noSession);
    expect((await anon.from('improvement_consent').select('allowed')).error?.code).toBe('42501');
    expect((await admin.rpc('improvement_consent_on', { p_user: ids.b })).data).toBe(true);
    expect((await admin.rpc('improvement_consent_on', { p_user: ids.a })).data).toBe(false);
  });

  // consent-and-review AC-4: a Take is a row of the command log, pruned after 14 days, so the review
  // item has to remember it. AC-5: feedback on it. The reviewer it lists is this describe's own throwaway account.
  test('a review item keeps that it aired and takes feedback, for a listed reviewer only', async () => {
    const [graphic, production] = [crypto.randomUUID(), crypto.randomUUID()];
    const made = '2026-12-01T10:00:00.000Z';
    const must = <T,>(r: { data: T; error: { message: string } | null }) => {
      expect(r.error).toBeNull();
      return r.data;
    };
    must(await admin.from('improvement_consent').insert({ user_id: ids.b, allowed: true }));
    must(await admin.from('documents').insert([
      { id: graphic, user_id: ids.b, kind: 'graphic', name: 'Strap', body: { id: graphic, name: 'Strap', type: 'lower-third', createdAt: made, updatedAt: made } },
      { id: production, user_id: ids.b, kind: 'show', name: 'Show', body: { id: production, name: 'Show', updatedAt: made, graphics: [{ id: 'pool-1', name: 'Strap on air', graphicId: graphic }] } },
    ]));
    const slug = must(await admin.from('control_shows').insert({ id: production, owner_id: ids.b, title: 'Show' }).select('slug').single())!.slug as string;
    const item = must(await admin.from('agent_review_items').insert({ user_id: ids.b, operation_id: crypto.randomUUID(), document_ids: [graphic], brief: 'a strap for a match' }).select('id').single())!.id as string;

    const read = () => admin.rpc('agent_review_item', { p_reviewer: ids.a, p_item: item });
    const anon = createClient(ownBackendUrl(), ANON_KEY, noSession);
    expect((await read()).error?.code, 'not listed').toBe('42501');
    expect((await anon.rpc('agent_review_item', { p_reviewer: ids.a, p_item: item })).error, 'the service key only').not.toBeNull();
    must(await admin.from('admin_users').insert({ user_id: ids.a, role: 'support' }));
    try {
      expect(must(await read()).graphics[0].outcome).toEqual({});
      must(await anon.rpc('control_send', { p_slug: slug, p_graphic: 'Strap on air', p_msg: { t: 'play' } }));
      const aired = must(await read()).graphics[0].outcome.firstAiredAt as string;
      expect(aired).toBeTruthy();
      must(await admin.from('control_events').delete().eq('show_id', production));
      expect(must(await read()).graphics[0].outcome).toEqual({ firstAiredAt: aired });
      expect(must(await admin.from('admin_audit_log').select('id').eq('action', 'review.read').eq('target_id', item)), 'every read logged').toHaveLength(3);
      // AC-5: a judgement is recorded, linked to the change it led to and counted; no one unlisted
      // may leave one, and the note is out of the service key's own reach.
      const judgement = { p_item: item, p_look: 'good', p_use: 'poor', p_note: 'the clock is hard to reach' };
      expect((await admin.rpc('agent_review_judge', { p_reviewer: ids.b, ...judgement })).error?.code, 'not listed').toBe('42501');
      const feedback = must(await admin.rpc('agent_review_judge', { p_reviewer: ids.a, ...judgement })) as string;
      const change = 'https://github.com/NoaCG/NoaCG-Studio/pull/3436';
      expect(must(await admin.rpc('agent_review_answer', { p_reviewer: ids.a, p_feedback: feedback, p_url: change }))).toBe(true);
      expect(must(await read()).feedback).toMatchObject([{ id: feedback, look: 'good', use: 'poor', note: judgement.p_note, answeredBy: change }]);
      expect((await admin.from('agent_review_feedback').select('note')).error?.code).toBe('42501');
      // Newest first, by type and by page. The older item's graphic is not in the library.
      const older = must(await admin.from('agent_review_items').insert({ user_id: ids.b, operation_id: crypto.randomUUID(), document_ids: [crypto.randomUUID()], brief: 'a clock', created_at: '2026-01-05T10:00:00.5Z' }).select('id').single())!.id as string;
      const list = async (page = {}) => (must(await admin.rpc('agent_review_list', { p_reviewer: ids.a, p_limit: 200, ...page })) as Array<{ id: string; createdAt: string; types: string[] }>)
        .filter((row) => [item, older].includes(row.id));
      const all = await list();
      expect(all).toMatchObject([{ id: item, types: ['lower-third'], feedback: 1, unanswered: 0 }, { id: older, types: ['deleted'], feedback: 0 }]);
      expect((await list({ p_type: 'lower-third' })).map((row) => row.id)).toEqual([item]);
      expect(await list({ p_type: 'ticker' })).toEqual([]);
      expect((await list({ p_before: all[0].createdAt })).map((row) => row.id)).toEqual([older]);
      // Turning the setting off takes the item, what became of it and the feedback, and leaves the graphic.
      must(await admin.from('improvement_consent').insert({ user_id: ids.b, allowed: false }));
      expect(must(await read())).toBeNull();
      expect(must(await admin.from('documents').select('id').eq('id', graphic))).toHaveLength(1);
    } finally {
      await admin.from('admin_users').delete().eq('user_id', ids.a);
    }
  });

  // AC-7: up to 20 items of the month before, with the graphic types taking turns, drawn once. The rows
  // sit in March 2001, where no real item can be.
  test('the monthly sample takes 20 items spread across the graphic types', async () => {
    const types = [...Array.from({ length: 60 }, () => 'lower-third'), 'ticker', 'bug', 'scoreboard', 'clock'];
    const graphics = types.map((type) => ({ id: crypto.randomUUID(), type }));
    expect((await admin.from('improvement_consent').insert({ user_id: ids.b, allowed: true })).error).toBeNull();
    expect((await admin.from('documents').insert(graphics.map(({ id, type }) => ({ id, user_id: ids.b, kind: 'graphic', name: type, body: { id, name: type, type } })))).error).toBeNull();
    expect((await admin.from('agent_review_items').insert(graphics.map(({ id }) => ({ user_id: ids.b, operation_id: crypto.randomUUID(), document_ids: [id], brief: 'a graphic', created_at: '2001-03-10T00:00:00Z' })))).error).toBeNull();
    const draw = async () => (await admin.rpc('agent_review_sample', { p_now: '2001-04-01T04:20:00Z' })).data;
    expect(await draw()).toBe(20);
    expect(await draw(), 'a month is drawn once').toBe(0);

    await admin.from('admin_users').insert({ user_id: ids.a, role: 'support' });
    try {
      const { data, error } = await admin.rpc('agent_review_sampled', { p_reviewer: ids.a });
      expect(error).toBeNull();
      const drawn = (data as Array<{ createdAt: string; types: string[] }>).filter((row) => row.createdAt.startsWith('2001-03'));
      expect(drawn).toHaveLength(20);
      expect(drawn.map((row) => row.types[0]).filter((type) => type !== 'lower-third').sort()).toEqual(['bug', 'clock', 'scoreboard', 'ticker']);
    } finally {
      await admin.from('admin_users').delete().eq('user_id', ids.a);
      await admin.from('improvement_consent').insert({ user_id: ids.b, allowed: false });
    }
  });

  // AC-6: a share is its own consent. It works with the setting off, is a copy, stays when the setting
  // is turned off, and leaves with its feedback when its owner stops sharing it.
  test('one graphic shared on purpose reaches a reviewer and leaves when its owner says so', async () => {
    const signedIn = async (who: 'a' | 'b') => {
      const client = createClient(ownBackendUrl(), ANON_KEY, noSession);
      expect((await client.auth.signInWithPassword({ email: emails[who], password })).error).toBeNull();
      return client;
    };
    const [a, b] = [await signedIn('a'), await signedIn('b')];
    const graphic = crypto.randomUUID();
    const body = { id: graphic, name: 'Strap', type: 'lower-third', updatedAt: '2026-12-01T10:00:00.000Z' };
    const version = body.updatedAt;
    expect((await b.from('improvement_consent').insert({ allowed: false })).error).toBeNull();
    expect((await b.rpc('review_share', { p_graphic: graphic, p_version: version, p_note: '' })).data, 'not in the cloud').toBeNull();
    expect((await b.from('documents').insert({ id: graphic, kind: 'graphic', name: 'Strap', body })).error).toBeNull();
    expect((await a.rpc('review_share', { p_graphic: graphic, p_version: version, p_note: '' })).data, 'not theirs').toBeNull();

    expect((await b.rpc('review_share', { p_graphic: graphic, p_version: '2026-12-01T10:00:01.000Z', p_note: '' })).data, 'a version the cloud lacks').toBeNull();

    const at = (await b.rpc('review_share', { p_graphic: graphic, p_version: version, p_note: 'the clock is hard to read' })).data;
    expect(at).toBeTruthy();
    expect((await a.rpc('review_share_state', { p_graphic: graphic })).data).toBeNull();
    expect((await a.rpc('review_unshare', { p_graphic: graphic })).error).toBeNull();
    const anon = createClient(ownBackendUrl(), ANON_KEY, noSession);
    expect((await anon.rpc('review_share', { p_graphic: graphic, p_version: version, p_note: '' })).error?.code).toBe('42501');
    // Turning the setting on and off leaves it, and so does a later edit of the user's own graphic.
    for (const allowed of [true, false]) expect((await b.from('improvement_consent').insert({ allowed })).error).toBeNull();
    expect((await b.from('documents').update({ body: { ...body, name: 'Edited' } }).eq('id', graphic)).error).toBeNull();
    expect((await b.rpc('review_share_state', { p_graphic: graphic })).data).toBe(at);

    await admin.from('admin_users').insert({ user_id: ids.a, role: 'support' });
    try {
      const item = (await admin.from('agent_review_items').select('id').eq('user_id', ids.b).eq('operation_id', graphic).single()).data!.id as string;
      const read = async () => (await admin.rpc('agent_review_item', { p_reviewer: ids.a, p_item: item })).data;
      expect(await read()).toMatchObject({ shared: true, owner: ids.b, brief: 'the clock is hard to read', graphics: [{ name: 'Strap', record: body }], feedback: [] });
      const listed = (await admin.rpc('agent_review_list', { p_reviewer: ids.a, p_type: 'lower-third', p_limit: 200 })).data as Array<{ id: string }>;
      expect(listed.find((row) => row.id === item)).toMatchObject({ shared: true, types: ['lower-third'], outcomes: {} });
      expect((await admin.rpc('agent_review_judge', { p_reviewer: ids.a, p_item: item, p_look: 'good', p_use: 'good' })).data).toBeTruthy();
      expect((await b.rpc('review_unshare', { p_graphic: graphic })).error).toBeNull();
      expect(await read()).toBeNull();
      expect((await b.rpc('review_share_state', { p_graphic: graphic })).data).toBeNull();
      expect((await b.from('documents').select('id').eq('id', graphic)).data, 'their own graphic stays').toHaveLength(1);
    } finally {
      await admin.from('admin_users').delete().eq('user_id', ids.a);
    }
  });

  test('off by default, follows the account across browsers, each change recorded', async ({ page, browser }) => {
    // Signed out the Privacy section shows analytics only.
    await page.goto('/app');
    await dismissWizard(page);
    await page.getByTestId('home-settings').click();
    await expect(page.getByTestId('analytics-toggle')).toBeVisible();
    await expect(page.getByTestId('improve-toggle')).toHaveCount(0);
    await page.keyboard.press('Escape');

    await signInAs(page, emails.a, password);
    await dismissWizard(page);
    await openPrivacy(page);
    const toggle = page.getByTestId('improve-toggle');
    await expect(toggle).not.toBeChecked();
    await expect(page.getByTestId('improve-state')).toHaveText('Off. Nothing is kept.');

    await toggle.check();
    await expect(page.getByTestId('improve-state')).toContainText('On since');
    await page.reload();
    await openPrivacy(page);
    await expect(page.getByTestId('improve-toggle')).toBeChecked();

    // Another browser, the same account: the setting is the account's.
    const other = await browser.newContext();
    try {
      const second = await other.newPage();
      await signInAs(second, emails.a, password);
      await dismissWizard(second);
      await openPrivacy(second);
      await expect(second.getByTestId('improve-toggle')).toBeChecked();
      await second.getByTestId('improve-toggle').uncheck();
      await expect(second.getByTestId('improve-state')).toHaveText('Off. Nothing is kept.');
    } finally {
      await other.close();
    }

    const record = await admin.from('improvement_consent').select('allowed, changed_at').eq('user_id', ids.a).order('seq');
    expect(record.error).toBeNull();
    expect(record.data?.map((row) => row.allowed)).toEqual([true, false]);
    for (const row of record.data ?? []) expect(Number.isNaN(Date.parse(row.changed_at))).toBe(false);
  });
});

// THE ACCOUNT STYLE PROFILE (docs/work-specs/account-style-profile/spec.md AC-1, #3435): the
// working mode, the default brand and a favourite with its note are set in one browser and read
// back in another, and a brand made before the profile existed still applies unchanged.
test.describe('account style profile', () => {
  test.skip(!haveCreds, 'needs E2E_EMAIL/E2E_PASSWORD');
  const domain = E2E_EMAIL.split('@')[1] || 'noacg.local';
  const email = `e2e-profile@${domain}`;
  const password = 'noacg-e2e-profile-pw';
  const noSession = { auth: { persistSession: false, autoRefreshToken: false } };
  let admin: SupabaseClient;
  let id = '';

  test.beforeAll(async () => {
    admin = createClient(SUPABASE_URL, serviceRoleKey(), noSession);
    id = await mintAccount(admin, email, password);
  });
  test.afterAll(async () => {
    if (id) await admin.auth.admin.deleteUser(id);
  });

  async function openBrandSettings(page: Page) {
    await page.getByTestId('account-button').click();
    await page.getByTestId('account-menu').getByRole('menuitem', { name: /Settings/ }).click();
    await expect(page.getByTestId('settings')).toBeVisible();
    await expect(page.getByTestId('profile-settings')).toBeVisible();
  }

  test('mode, default brand and a favourite with its note follow the account to another browser', async ({ browser }) => {
    // Each browser profile is its own machine: its own client address, so the Settings visits here
    // (each lists agent keys and connectors) count against this walk's own rate-limit bucket
    // (api/_lib/http.ts ipHash), not the one the connector specs later in the shard share.
    // Only the app's own /api calls carry it: a header on the cross-origin backend calls would ask
    // that origin's CORS to allow it.
    const machine = async (n: number) => {
      const context = await browser.newContext();
      await context.route('**/api/me/**', (route) => route.continue({ headers: { ...route.request().headers(), 'x-forwarded-for': `10.88.0.${n}` } }));
      return context;
    };
    const first = await (await machine(1)).newPage();
    await signInOnHome(first, email, password);
    // A brand saved the way every brand was before the profile, and a graphic to star.
    const brand = {
      styleTag: 'minimal',
      palette: { id: 'captured', name: 'Captured', styleTags: ['minimal'], accent: '#d4a017', text: '#ffffff', textDim: 'rgba(255,255,255,0.7)', panel: 'rgba(12,14,18,0.92)' },
      fontId: 'oswald',
      customFont: null,
      notes: 'Calm, no exclamation marks',
    };
    const lookId = await first.evaluate(async (b) => {
      const { createLook } = await __noacgImport('/src/model/packets.ts');
      const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
      const { createGraphic } = await __noacgImport('/src/model/library.ts');
      const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
      const look = createLook('Club gold', b);
      const made = createGraphic({ ...variantsFor('lower-third')[0].create({}), name: 'Winner card' }, { name: 'Winner card' });
      if (made.error) throw new Error(made.error);
      const failure = await commitDurableWrites();
      if (failure) throw new Error(failure);
      return look.id;
    }, brand);

    await openBrandSettings(first);
    await first.getByTestId('profile-mode').selectOption('interview');
    await first.getByTestId('profile-default-brand').selectOption(lookId);
    await first.keyboard.press('Escape');
    await first.goto('/app#/home/graphics');
    const row = first.locator('.lib-row', { hasText: 'Winner card' });
    await row.getByTestId('row-menu').click();
    await first.getByTestId('favourite-graphic').click();
    await row.getByTestId('favourite-note').fill('keep the gold edge');
    await row.getByTestId('favourite-note').press('Enter');
    await expect(row.getByTestId('favourite-star')).toHaveAttribute('title', /keep the gold edge/);
    await first.evaluate(async () => (await __noacgImport('/src/backend/syncController.ts')).syncNow());
    await settleSync(first);

    // The account holds one profile row with all three.
    const row0 = await admin.from('documents').select('body').eq('user_id', id).eq('kind', 'profile').eq('deleted', false);
    expect(row0.data).toHaveLength(1);
    expect(row0.data![0].body).toMatchObject({ mode: 'interview', defaultBrandId: lookId, favourites: [{ note: 'keep the gold edge' }] });

    // A second browser profile, signed in to the same account, shows the same values.
    const second = await (await machine(2)).newPage();
    await signInOnHome(second, email, password);
    await openBrandSettings(second);
    await expect(second.getByTestId('profile-mode')).toHaveValue('interview');
    await expect(second.getByTestId('profile-default-brand')).toHaveValue(lookId);
    await second.keyboard.press('Escape');
    await second.goto('/app#/home/graphics');
    await expect(second.locator('.lib-row', { hasText: 'Winner card' }).getByTestId('favourite-star')).toHaveAttribute('title', /keep the gold edge/);
    // The brand made before the profile applies exactly as it was saved.
    const applied = await second.evaluate(async () => (await __noacgImport('/src/model/packets.ts')).loadBrand());
    expect(applied).toMatchObject(brand);
  });
});
