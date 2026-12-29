// CONFIGURED TRIGGERS: a change to a path below prints "also run npm run test:e2e:live:queued"
// (scripts/e2e-lists.mjs). The offline suite cannot walk what these paths change.
//
// PASSWORD RECOVERY (https://github.com/NoaCG/NoaCG-Studio/blob/01f6cfd26c21be5205177e7f2b540c7fb06f9bb4/docs/backlog/password-reset-link-lands-nowhere.md): the same shape as
// agent access. Offline the route is INERT by design and e2e/auth.spec.ts can only pin that
// it stays inert; the expired-link card, the resend door and the pre-route fragment key are
// only reachable against a real project (e2e/configured/anonymous.spec.ts). A change here
// that broke the live path would leave every offline spec green.
// covers: src/backend/recoveryLink.ts, src/components/auth/PasswordRecoveryPage.tsx
//
// WHAT AN ACCOUNT IS FOR, and where a save goes in each state. The dialog and the inline gate
// only render with a backend, so the sentence they carry (accountCopy.ts) and its two shapes
// are pinned in e2e/configured/anonymous.spec.ts alone; the save dialog's signed-in and
// signed-out lines are pinned in signed-in-ux.spec.ts and anonymous.spec.ts, and offline
// auth.spec.ts can only pin that it says neither.
// covers: src/components/auth/{accountCopy.ts,SignInDialog.tsx,SignInPrompt.tsx}
// covers: src/components/save/SaveDialogs.tsx
//
// SIGNING UP: what the dialog says after "Create account" is decided from the server's reply, and
// only a real project can give the reply with a session (the "signing up" block at the end).
// covers: src/backend/{auth,signUpOutcome}.ts
//
// THE ACCOUNT QUESTION WHEN A PRODUCTION OPENS (#2128): the chip's panel opening by itself, once,
// and an empty production following a sign-in into the account. Offline the chip renders nothing.
// covers: src/components/home/{signInAtOpen,useSignInCarry}.ts
//
// SIGN IN AND BRING THIS PRODUCTION (#2948): a signed-out production that holds work moves into the
// account whole, from the chip and from Publish, and the signed-out copy stays.
// covers: src/components/home/{bringOnSignIn,bringProduction,signInBringNote,useSignInBring}.ts
//
// READS ONLY ACCOUNTS MAY MAKE (#2800): a signed-out production page and its OBS dock take the
// signed-out answer themselves; only a real project refuses the read, so only it can show none is made.
// covers: src/backend/partialWrites.ts, src/components/home/useAutoPublish.ts
// covers: src/backend/productionCopies.ts, src/control/productionDataApi.ts, src/control/hostedControl.ts
//
// DRAW ON A PICTURE never opens the library, so an account change in another tab reloads neither of its
// pages. Offline no page follows the account, so only a backend can show it.
// covers: src/app/drawHash.ts

import { test, expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { deleteAccountByEmail, dismissWizard, E2E_EMAIL, mintAccount, haveServiceKey, serviceRoleKey, signInOnHome, ownBackendUrl, SUPABASE_URL, unpublishForCleanup } from './_helpers';
import { bootstrapGraphic, openWorkingGraphicInEditor } from '../_create';
import { chooseType, pickDesign } from '../_browse';
import { chooseNoacgAgent } from '../_ai-step';
import { ACCOUNT_IS_FOR, NO_ACCOUNT_NEEDED } from '../../src/components/auth/accountCopy';
import { awaitDurableReady, settleDurableWrites } from '../_durable';

// Era 5.6 — the open editor. With a backend CONFIGURED, an anonymous visitor can still do the whole
// core workflow (create → preview → export) with no account; only the account features (cloud sync,
// community, AI, show chat) prompt for sign-in. Needs the configured dev server but NO credentials,
// so it runs even when E2E_EMAIL/PASSWORD are unset.

test.describe('anonymous visitor (open editor)', () => {
  test.skip(!SUPABASE_URL, 'set VITE_SUPABASE_URL to run the configured-mode suite');

  test('an account change in another tab leaves a picture that a mixer is showing', async ({ page, context }) => {
    await page.goto('/app#/draw');
    const opened = context.waitForEvent('page');
    await page.getByRole('button', { name: 'Open the picture window' }).click();
    const picture = await opened;
    const png = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.getContext('2d')!.fillStyle = 'blue';
      return c.toDataURL().split(',')[1];
    });
    await page.locator('input[type="file"]').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    await page.getByRole('button', { name: 'Take', exact: true }).click();
    await expect(page.getByTestId('draw-held').locator('svg')).toBeVisible();
    // The studio in a third tab reloads on the change; these two do not.
    const studio = await context.newPage();
    await studio.goto('/app#/home');
    await expect(studio.locator('.topbar').first()).toBeVisible();
    for (const p of [page, picture, studio]) await p.evaluate(() => { (window as unknown as { same: boolean }).same = true; });
    const other = await context.newPage();
    await other.goto('/favicon-32.png');
    await other.evaluate(() => localStorage.setItem('spx-gfx-account', 'somebody'));
    await expect.poll(() => studio.evaluate(() => (window as unknown as { same?: boolean }).same ?? false).catch(() => true)).toBe(false);
    await expect(studio.locator('.topbar').first()).toBeVisible(); // the studio is back, so theirs would be too
    for (const p of [page, picture]) expect(await p.evaluate(() => (window as unknown as { same?: boolean }).same)).toBe(true);
    await expect(page.getByTestId('draw-held').locator('svg')).toBeVisible();
  });

  test('creates a graphic and reaches export with no account', async ({ page }) => {
    // THE STUDENT'S OWN ROUTE, which is what this test is for: wizard → Finish → export, with
    // the editor never opening. It used to walk out through the Finish step's old code-editor
    // door, which is gone for everyone since 2026-09-24 (e2e/no-old-editor.spec.ts). Exporting
    // is not a reward for opening an editor, and neither is proving that it works without an
    // account.
    await page.goto('/app');
    // No wall: the creation wizard opens straight away and no sign-in dialog is up.
    await expect(page.locator('.wz-modal')).toBeVisible();
    await expect(page.locator('.auth-card')).toHaveCount(0);

    await page.locator('[data-entry="template"]').click();
    await chooseType(page, 'Lower thirds');
    await pickDesign(page, 'Hairline');
    await page.getByTestId('wz-skip-to-finish').click();
    await expect(page.locator('.wz-finish-summary')).toContainText('Hairline');
    // The old code-editor door is absent and the export door is not.
    await expect(page.getByTestId('wz-finish-editor')).toHaveCount(0);
    await page.getByTestId('wz-finish-export').click();

    // Export works signed out: validation and the targets are core, not account features.
    await expect(page.getByTestId('export-window')).toBeVisible();
    await expect(page.getByTestId('export-window')).toContainText(/SPX/);
    await expect(page.getByTestId('signin-prompt')).toHaveCount(0);
  });

  test('the wizard a first visit opens on says "Not signed in" and offers Sign in beside Home', async ({ page }) => {
    // The wizard covers the studio full screen, and it is where /app and the landing's "Start
    // creating" put a first-time visitor. Its header used to carry no account control at all,
    // so a signed-out student had no word that they were signed out and no way to sign in or
    // make an account without first finding their way out of it.
    await page.goto('/app');
    const header = page.locator('.wz-wizard .wz-header');
    await expect(header).toBeVisible();
    await expect(header.getByTestId('wz-home')).toBeVisible();
    await expect(header.getByTestId('auth-state')).toHaveText('Not signed in');
    await header.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.locator('.auth-card')).toBeVisible();
  });

  test('the AI door offers a free account, not just a sign-in', async ({ page }) => {
    // Anonymous Lite stays OFF by decision, so this gate is the product's whole answer to a
    // student who has no account: it must name the free account and offer making one. A lone
    // "Sign in" told them to do something they cannot do.
    await page.goto('/app');
    // The entry card has no edition or pricing language in configured mode either.
    await expect(page.locator('[data-entry="ai"] .hint')).not.toContainText(/NoaCG Lite|Free with|included/);
    await page.locator('[data-entry="ai"]').click();
    // The gate belongs to the NoaCG agent: the step opens on the coding-agent route, which no
    // account gates, and the sign-in ask appears once the visitor chooses the NoaCG agent.
    await expect(page.getByTestId('signin-prompt')).toHaveCount(0);
    await chooseNoacgAgent(page);

    const prompt = page.getByTestId('signin-prompt');
    await expect(prompt).toBeVisible();
    await expect(prompt).toContainText(/free NoaCG account/);

    // Create-account leads, sign-in stays beside it, and the dialog opens ON the signup half.
    await prompt.getByTestId('signin-prompt-signup').click();
    await expect(page.locator('.auth-card')).toBeVisible();
    await expect(page.locator('.auth-submit')).toHaveText('Create account');
    const legal = page.locator('.auth-legal');
    await expect(legal).toHaveText(
      'By creating an account, you agree to the Terms and acknowledge the Privacy Policy.',
    );
    await expect(legal.getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms');
    await expect(legal.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/privacy');
    // Closed with the dialog's OWN ✕, not Escape: Escape reaches the wizard behind it too, and
    // a closed wizard takes the gate under test off the page.
    await page.locator('.auth-card .gallery-close').click();
    await expect(page.locator('.auth-card')).toHaveCount(0);

    await prompt.getByTestId('signin-prompt-signin').click();
    await expect(page.locator('.auth-submit')).toHaveText('Sign in');
    await page.locator('.auth-card .gallery-close').click();

    // The IMPORT half stays outside the gate — its "Use it unchanged (no AI)" door only appears
    // once a file is dropped, so what is assertable here is that the drop zone is still live.
    await expect(page.locator('.wz-drop')).toBeVisible();
  });

  test('account features prompt for sign-in instead of walling the app', async ({ page }) => {
    await page.goto('/app#/home');
    await expect(page.getByTestId('home-page')).toBeVisible();
    await expect(page.getByTestId('auth-state')).toHaveText('Not signed in');
    await expect(page.locator('.auth-status')).toHaveCount(0);
    expect(ACCOUNT_IS_FOR).toMatch(/free account/);
    expect(ACCOUNT_IS_FOR).toMatch(/any computer/);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    const card = page.locator('.auth-card');
    await expect(card.getByTestId('auth-reason')).toHaveText(ACCOUNT_IS_FOR);
    await expect(card.getByTestId('auth-account-for')).toHaveText(NO_ACCOUNT_NEEDED);
    await card.locator('.gallery-close').click();
    await expect(card).toHaveCount(0);
    await page.getByTestId('home-new-project').click();
    await page.locator('[data-entry="ai"]').click();
    await chooseNoacgAgent(page);
    const prompt = page.getByTestId('signin-prompt');
    await expect(prompt).toBeVisible();
    await expect(prompt.getByTestId('signin-prompt-for')).toHaveText(ACCOUNT_IS_FOR);
    await prompt.getByTestId('signin-prompt-signin').click();
    await expect(card).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(card).toHaveCount(0);
    // Escape also rewinds the wizard, so the no-account creation route is still available.
    await expect(page.locator('[data-entry="template"]')).toBeVisible();
  });

  test('an expiry notification leaves anonymous creation usable and sign-in stays explicit', async ({ page }) => {
    // Expiry no longer raises a modal over the operator's keys. Cached account authoring is
    // paused with a recovery notice; an anonymous workspace remains clearly local and usable: the
    // header's cloud chip says Local, and no recovery notice appears, since there is no account
    // to recover. Actual account loss and preserved pending work are covered by
    // studio-evening-reliability.
    await page.goto('/app');
    await expect(page.locator('.wz-modal')).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('spx-session-expired')));
    const card = page.locator('.auth-card');
    await expect(card).toHaveCount(0);
    const chip = page.getByTestId('sync-status');
    await expect(chip).toHaveText('Local');
    await expect(chip).toHaveAttribute('data-tone', 'local');
    await expect(page.getByTestId('account-save-notice')).toHaveCount(0);
    await page.locator('[data-entry="template"]').click();
    await expect(page.getByTestId('wz-browse-type')).toBeEnabled();
    await page.getByTestId('creation-wizard').getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(card).toBeVisible();
    await expect(card.getByTestId('auth-reason')).toContainText(ACCOUNT_IS_FOR);
    await expect(card.getByTestId('auth-account-for')).toContainText(NO_ACCOUNT_NEEDED);
    await expect(card.locator('.auth-submit')).toHaveText('Sign in');
  });

  test('signed out, the save dialog says the graphic stays on this computer', async ({ page }) => {
    // The state, said at the one moment it has a consequence. The topbar's "Not signed in" is
    // the quietest thing on the bar by design, and the student the owner worries about (2026-09-10)
    // is the one who never reads it and loses a lab session's work. A save is the moment they are
    // looking. The signed-in half is signed-in-ux.spec.ts, and the offline suite pins that an
    // offline build says neither (e2e/auth.spec.ts).
    await bootstrapGraphic(page, 'Hairline');
    await openWorkingGraphicInEditor(page);
    await page.getByTestId('save-graphic').click();
    const where = page.getByTestId('save-where');
    await expect(where).toContainText('on this computer only');
    await expect(where).not.toContainText('any computer you sign in on');
  });

  test('signed out, Start production says it needs an account and offers sign-in right there', async ({ page }) => {
    // Owner, production, 2026-09-22: "Start production" did NOTHING while signed out. The page
    // did ask for the sign-in dialog, but the production route never mounted one - the dialog
    // lived inside the Home, editor and video shells only, so the request set a store flag
    // nothing on screen was reading. It is mounted once in App.tsx now, for every route.
    await page.goto('/app');
    await dismissWizard(page);
    // A production of its own, made the way the model makes one, and opened by a hash change
    // rather than a reload so no durable write can be lost in between (e2e/AGENTS.md).
    const id = await page.evaluate(async () => {
      const { createShowNamed } = await __noacgImport('/src/model/shows.ts');
      return createShowNamed('Logged Out Show').id;
    });
    await page.evaluate((showId) => { window.location.hash = `#/production/${showId}`; }, id);
    await expect(page.getByTestId('production-page')).toBeVisible();

    // The button is live, and its tooltip already says what it needs before anyone presses it.
    const start = page.getByTestId('production-publish');
    await expect(start).toBeEnabled();
    await expect(start).toHaveAttribute('title', /free account/);

    // Pressed: the dialog opens on THIS page, and its first line says why in plain words.
    await start.click();
    const card = page.locator('.auth-card');
    await expect(card).toBeVisible();
    await expect(card.getByTestId('auth-reason')).toContainText('puts it online');
    await expect(card.getByTestId('auth-reason')).toContainText('free account');
    await expect(card.getByTestId('auth-account-for')).toContainText(NO_ACCOUNT_NEEDED);
    await expect(card.locator('.auth-submit')).toHaveText('Sign in');
    await expect(card.locator('.auth-toggle', { hasText: 'Create a free account' })).toBeVisible();

    // Declining leaves the production exactly as it was: still local, still unpublished, and
    // the page still usable - no half-published state, and no wall.
    await card.locator('.gallery-close').click();
    await expect(card).toHaveCount(0);
    await expect(start).toBeVisible();
    await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'false');
    await expect(page.getByTestId('production-status')).toContainText('Not published');
    // Nothing was tried, so the panel reports no failure and points at no note.
    await expect(page.getByTestId('production-status-panel')).toBeVisible();
    await expect(page.getByTestId('playout-panel-problems')).toHaveCount(0);
  });

  test('signed out, opening an empty production asks once, without holding anything up', async ({ page, browser }, testInfo) => {
    // #2128: the account question used to come first at Publish, after the work was done. Now the
    // cloud chip's own panel opens by itself the first time an empty production opens, once per
    // device. It is a popover, not a dialog: local work carries on under it.
    await page.goto('/app');
    await dismissWizard(page);
    const make = (name: string) => page.evaluate(async (n) => {
      const { createShowNamed } = await __noacgImport('/src/model/shows.ts');
      return createShowNamed(n).id as string;
    }, name);
    const open = (showId: string) => page.evaluate((id) => { window.location.hash = `#/production/${id}`; }, showId);
    const first = await make('Asked Show');
    await open(first);
    await expect(page.getByTestId('production-page')).toBeVisible();
    const panel = page.getByTestId('sync-panel');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('Saved on this device only');
    await expect(panel.getByTestId('sync-action')).toHaveText('Sign in');
    await expect(page.getByTestId('sync-status')).toHaveAttribute('aria-expanded', 'true');
    // Not a wall: no dialog, and the press that dismisses it still reaches what it was aimed at.
    await expect(page.locator('[aria-modal="true"]')).toHaveCount(0);
    await expect(page.locator('.auth-card')).toHaveCount(0);
    await testInfo.attach('production-opens-asking', { body: await page.screenshot(), contentType: 'image/png' });
    await page.getByTestId('production-setup').click();
    await expect(panel).toHaveCount(0);
    await expect(page.getByTestId('export-production')).toBeVisible();
    await page.keyboard.press('Escape');

    // Asked once: not again on this production, after a reload, or on the next new one.
    await page.evaluate(() => { window.location.hash = '#/home'; });
    await expect(page.getByTestId('home-page')).toBeVisible();
    await open(first);
    await expect(page.getByTestId('production-page')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('production-page')).toBeVisible();
    await open(await make('Second Show'));
    await expect(page.getByTestId('production-name')).toHaveText('Second Show');
    await expect(page.getByTestId('sync-status')).toHaveText('Local');
    await expect(panel).toHaveCount(0);
    await testInfo.attach('production-opens-after-asking', { body: await page.screenshot(), contentType: 'image/png' });

    // A production that already holds work is never asked over: a sign-in opens the account's own
    // library, so it would hide that work.
    const fresh = await browser.newContext();
    try {
      const other = await fresh.newPage();
      await other.goto('/app');
      await dismissWizard(other);
      const busy = await other.evaluate(async () => {
        const { createShowNamed, addGraphicToShow } = await __noacgImport('/src/model/shows.ts');
        const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
        const id = createShowNamed('Busy Show').id as string;
        const { error } = addGraphicToShow(id, variantsFor('lower-third')[0].create({}));
        if (error) throw new Error(error);
        return id;
      });
      await other.evaluate((id) => { window.location.hash = `#/production/${id}`; }, busy);
      await expect(other.getByTestId('production-name')).toHaveText('Busy Show');
      await expect(other.getByTestId('sync-status')).toHaveText('Local');
      await expect(other.getByTestId('sync-panel')).toHaveCount(0);
    } finally {
      await fresh.close();
    }
  });

  test('signed out, a control-panel link offers a sign-in that actually opens', async ({ page }) => {
    // The same missing mount, one route over: a control-panel link to a graphic this browser has
    // never synced shows "Sign in to open this panel", and its button used to do nothing.
    await page.goto('/app');
    await dismissWizard(page);
    await page.evaluate(() => { window.location.hash = '#/control/00000000-0000-4000-8000-000000000000'; });
    const lookup = page.getByTestId('control-lookup');
    await expect(lookup).toContainText('Sign in to open this panel');
    await lookup.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.locator('.auth-card')).toBeVisible();
    await expect(page.locator('.auth-card').getByTestId('auth-reason')).toContainText('control panel');
  });

  test('signed out, a published production page and its OBS dock ask nothing only accounts may read', async ({ page, context }) => {
    // #2800: each of these was refused (permission denied) and logged as a database ERROR on every
    // load of a signed-out page, the OBS dock among them, burying real errors in a show's logs.
    const accountsOnly = /\/rest\/v1\/(rpc\/(team_overview|partial_writes_state|auto_publish_state|production_copies_state|control_compose_graphics)|documents|control_shows|team_productions|teams|team_members)\b/;
    await page.goto('/app');
    await dismissWizard(page);
    await awaitDurableReady(page);
    const id = await page.evaluate(async () => {
      const { createShowNamed, addGraphicToShow, loadShows, upsertShow } = await __noacgImport('/src/model/shows.ts');
      const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
      const id = createShowNamed('Published Show').id as string;
      const { error } = addGraphicToShow(id, variantsFor('lower-third')[0].create({}));
      if (error) throw new Error(error);
      upsertShow({ ...loadShows().find((s: { id: string }) => s.id === id), hostedSlug: 'signed-out-probe' });
      return id;
    });
    await settleDurableWrites(page);
    // A point after everything the page has asked so far: the auth library answers session reads
    // first come, first served, and every read below asks for the session (twice, once to decide
    // and once to send), so a read sent after two more session reads leaves after all of them.
    const settled = (on: Page) => on.evaluate(async () => {
      const { getSupabase } = await __noacgImport('/src/backend/supabase.ts');
      const sb = await getSupabase();
      await sb.auth.getSession();
      await sb.rpc('panel_list', { p_slug: 'signed-out-probe' });
    });
    for (const [view, shown] of [['production', 'production-page'], ['dock', 'live-dock']] as const) {
      // A cold load, each: what the page asks as it boots is asked after the listener is on.
      const cold = await context.newPage();
      await cold.clock.install();
      const asked: string[] = [];
      cold.on('request', (request) => { if (accountsOnly.test(request.url())) asked.push(request.url()); });
      await cold.goto(`/app#/${view}/${id}`);
      await expect(cold.getByTestId(shown)).toBeVisible();
      await settled(cold);
      // The 30 s pass: the publisher's check and the output's heartbeat read.
      await cold.clock.fastForward(31_000);
      await settled(cold);
      expect(asked, `${view}: reads granted to accounts only`).toEqual([]);
      await cold.close();
    }
  });

  test('a dead reset link says so, and offers a new one', async ({ page }) => {
    // https://github.com/NoaCG/NoaCG-Studio/blob/01f6cfd26c21be5205177e7f2b540c7fb06f9bb4/docs/backlog/password-reset-link-lands-nowhere.md. Supabase hands a rejected link back in
    // the FRAGMENT (measured 2026-09-04 against the hosted project:
    // `?recovery=1#error=access_denied&error_code=otp_expired&error_description=...`), and until
    // this route existed both an expired link and a wrong destination were the same blank page.
    // No credentials needed: nothing here reaches an account.
    await page.goto('/app?recovery=1#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired');
    await expect(page.getByTestId('recovery-expired')).toBeVisible();
    // The provider's own words, not a shrug.
    await expect(page.getByTestId('recovery-expired')).toContainText('Email link is invalid or has expired');
    // A way forward, and a way out - a full-screen surface must never strand the reader.
    await expect(page.getByTestId('recovery-resend')).toBeVisible();
    await expect(page.getByTestId('recovery-to-studio')).toBeVisible();
    await page.getByTestId('recovery-to-studio').click();
    await expect(page.locator('.topbar')).toBeVisible();
    await expect(page.getByTestId('password-recovery-page')).toHaveCount(0);
  });

  test('a reset link that predates the route still opens the recovery page', async ({ page }) => {
    // Every mail already in somebody's inbox points at bare `/app`. Supabase marks it in the
    // fragment it appends, so `type=recovery` is the key that cannot be lost - see the branch in
    // App.tsx. The token here is nonsense, so no session forms and the page must say the link
    // cannot be used rather than dropping the reader into the studio with no explanation.
    await page.goto('/app#access_token=not-a-real-token&expires_in=3600&token_type=bearer&type=recovery');
    await expect(page.getByTestId('password-recovery-page')).toBeVisible();
    await expect(page.getByTestId('recovery-expired')).toBeVisible();
    // It names its own tab: the routed surface under this address must not.
    await expect(page).toHaveTitle('NoaCG - reset your password');
  });
});

// SIGNING UP (issue #794). What the dialog says after "Create account" is decided by the server's
// reply (src/backend/signUpOutcome.ts): a reply with a session is a working account, so the visitor
// is signed in and told nothing about email; only a reply without one says to check the inbox.
// Every sign-up used to be told to confirm an email, though this project sends none.

/** Open the dialog's create-account half from Home, or from the wizard's header where a first
 *  visit lands, and log every note the dialog ever puts in the DOM - however briefly, and across
 *  the reload a sign-in makes onto the account's library - so a note that flashes before the
 *  dialog closes is caught, not only one that stays. */
async function openSignUp(page: Page, from: 'home' | 'wizard' = 'home'): Promise<string[]> {
  const notes: string[] = [];
  page.on('console', (message) => {
    const text = message.text();
    if (text.startsWith('auth-note: ')) notes.push(text.slice('auth-note: '.length));
  });
  await page.addInitScript(() => {
    const seen = new Set<string>();
    new MutationObserver(() => {
      for (const note of document.querySelectorAll('.auth-note')) {
        const text = note.textContent ?? '';
        if (!seen.has(text)) console.info(`auth-note: ${text}`);
        seen.add(text);
      }
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  // The wizard covers Home, so its own header is where the account control is pressed.
  const bar = from === 'home' ? page.locator('body') : page.locator('.wz-wizard .wz-header');
  if (from === 'home') {
    await page.goto('/app#/home');
    await expect(page.getByTestId('home-page')).toBeVisible();
  } else {
    await page.goto('/app#/new');
    await expect(page.getByTestId('creation-wizard')).toBeVisible();
  }
  await expect(bar.getByTestId('auth-state')).toHaveText('Not signed in');
  await bar.locator('.auth-signin').click();
  await page.locator('.auth-card').getByRole('button', { name: 'New here? Create a free account' }).click();
  await expect(page.locator('.auth-submit')).toHaveText('Create account');
  return notes;
}

/** HOME SURVIVES SIGN-UP AND LOGIN (docs/work-specs/agent-delivery/spec.md AC-1). The wizard's
 *  Home door sits inside the window and opens Home at each width the criterion names, on a full
 *  load of the wizard, so the answer is the boot's and not a state left over from the last press.
 *  The review that asked for this found it already true (evidence/review-baseline.md); this is
 *  the regression that keeps it so. */
async function homeOpensFromTheWizard(page: Page, when: string): Promise<void> {
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('about:blank');
    await page.goto('/app#/new');
    const home = page.locator('.wz-wizard .wz-header').getByTestId('wz-home');
    await expect(home, `Home in the wizard ${when}, ${width}px`).toBeInViewport();
    await home.click();
    await expect(page.getByTestId('home-page'), `Home opens ${when}, ${width}px`).toBeVisible();
    await expect(page.getByTestId('creation-wizard')).toHaveCount(0);
  }
}

test.describe('signing up (configured)', () => {
  test.skip(!SUPABASE_URL, 'set VITE_SUPABASE_URL to run the configured-mode suite');

  test('a new account that works at once is signed in, never told to check an email, and keeps Home', async ({ page, browser }) => {
    test.skip(!haveServiceKey, 'needs SUPABASE_SERVICE_ROLE_KEY to delete the account it makes');
    // Nine full loads of the wizard, three at each width, and a second browser's sign-in.
    test.setTimeout(150_000);
    const settings = (await (
      await fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: serviceRoleKey() } })
    ).json()) as { mailer_autoconfirm?: boolean };

    const admin = createClient(SUPABASE_URL, serviceRoleKey(), { auth: { persistSession: false } });
    const email = `e2e-sign-up@${E2E_EMAIL.split('@')[1] || 'noacg.local'}`;
    const password = 'noacg-e2e-sign-up-pw';
    await deleteAccountByEmail(admin, email); // a leftover from a run that died before its cleanup

    try {
      await homeOpensFromTheWizard(page, 'before sign-up');
      await page.setViewportSize({ width: 1440, height: 900 });
      const notes = await openSignUp(page, 'wizard');
      // The reply itself, so the walk below is known to be the session case it claims to be.
      let repliedWithSession = false;
      if (settings.mailer_autoconfirm === true) {
        // Confirmations off, as on the hosted project: the real sign-up, and its real reply.
        await page.route('**/auth/v1/signup*', async (route) => {
          const response = await route.fetch();
          repliedWithSession = Boolean(((await response.json()) as { access_token?: string }).access_token);
          await route.fulfill({ response });
        });
      } else {
        // This project confirms addresses, or does not say (the staging project behind
        // hosted-latency.yml skipped here on 2026-10-09), so a real sign-up could send an email. Serve the reply confirmations off would give instead: the account,
        // made through the admin API, and a real session for it.
        await mintAccount(admin, email, password);
        const anon = createClient(ownBackendUrl(), process.env.VITE_SUPABASE_ANON_KEY ?? '', { auth: { persistSession: false } });
        const { data, error } = await anon.auth.signInWithPassword({ email, password });
        if (error || !data.session) throw new Error(`could not open a session for ${email}: ${error?.message}`);
        const session = data.session;
        await page.route('**/auth/v1/signup*', async (route) => {
          repliedWithSession = true;
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(session) });
        });
      }
      await page.locator('#auth-email').fill(email);
      await page.locator('#auth-pass').fill(password);
      await page.locator('.auth-card').getByRole('button', { name: 'Create account', exact: true }).click();

      // Signed in: the wizard's header names the new account and the dialog is gone.
      const bar = page.locator('.wz-wizard .wz-header');
      await expect(bar.locator('.auth-status')).toBeVisible({ timeout: 20_000 });
      await expect(bar.getByTestId('auth-state')).toHaveText('e2e-sign-up');
      await expect(page.locator('.auth-card')).toHaveCount(0);
      expect(repliedWithSession, 'the server answered the sign-up with a session').toBe(true);
      // And at no point did it say to go and confirm an email.
      expect(notes, 'notes the dialog showed').toEqual([]);
      // Immediately after, Home is still in the wizard the account was made in, and then on
      // every width; and again after a later login in a browser that never saw the account.
      await expect(bar.getByTestId('wz-home')).toBeInViewport();
      await homeOpensFromTheWizard(page, 'after sign-up');
      const later = await browser.newContext();
      try {
        const again = await later.newPage();
        await signInOnHome(again, email, password);
        await homeOpensFromTheWizard(again, 'after login');
      } finally {
        await later.close();
      }
    } finally {
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await deleteAccountByEmail(admin, email);
    }
  });

  test('a sign-up that waits on a confirmation says to check the email, and signs nobody in', async ({ page }) => {
    // What GoTrue answers when the project confirms addresses: the new user, no session. Served
    // here so no account is made and no email is sent.
    await page.route('**/auth/v1/signup*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: '00000000-0000-4000-8000-000000000794',
          aud: 'authenticated',
          role: 'authenticated',
          email: 'e2e-unconfirmed@noacg.local',
          confirmation_sent_at: new Date().toISOString(),
          app_metadata: { provider: 'email', providers: ['email'] },
          user_metadata: {},
          identities: [{ id: '00000000-0000-4000-8000-000000000794', provider: 'email' }],
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          is_anonymous: false,
        }),
      }),
    );
    await openSignUp(page);
    await page.locator('#auth-email').fill('e2e-unconfirmed@noacg.local');
    await page.locator('#auth-pass').fill('noacg-e2e-sign-up-pw');
    await page.locator('.auth-card').getByRole('button', { name: 'Create account', exact: true }).click();
    await expect(page.locator('.auth-note')).toHaveText('Check your email to confirm your account, then sign in.');
    await expect(page.locator('.auth-card')).toBeVisible();
    await expect(page.getByTestId('auth-state')).toHaveText('Not signed in');
  });

  test('signing in from the ask an empty production raised opens that production in the account', async ({ page }, testInfo) => {
    test.skip(!haveServiceKey, 'needs SUPABASE_SERVICE_ROLE_KEY to make and delete the account it signs in to');
    // #2128: a sign-in opens the account's own library and leaves the signed-out workspace behind
    // (backend/accountLibrary.ts), so the page signed in from used to read "not found". An empty
    // production loses nothing by moving, and its name comes along.
    const admin = createClient(SUPABASE_URL, serviceRoleKey(), { auth: { persistSession: false } });
    const email = `e2e-sign-in-at-open@${E2E_EMAIL.split('@')[1] || 'noacg.local'}`;
    const password = 'noacg-e2e-sign-in-at-open-pw';
    await mintAccount(admin, email, password);
    try {
      await page.goto('/app');
      await dismissWizard(page);
      const anonymous = await page.evaluate(async () => {
        const { createShowNamed } = await __noacgImport('/src/model/shows.ts');
        return createShowNamed('Carried Show').id as string;
      });
      await page.evaluate((id) => { window.location.hash = `#/production/${id}`; }, anonymous);
      const panel = page.getByTestId('sync-panel');
      await expect(panel).toBeVisible();
      await panel.getByTestId('sync-action').click();
      await page.locator('#auth-email').fill(email);
      await page.locator('#auth-pass').fill(password);
      await page.locator('.auth-card').getByRole('button', { name: 'Sign in', exact: true }).click();

      // The reload lands on a production of the same name, now the account's, at its own address.
      await expect(page).toHaveURL((url) => url.hash.startsWith('#/production/') && !url.hash.includes(anonymous), { timeout: 60_000 });
      await expect(page.getByTestId('production-name')).toHaveText('Carried Show', { timeout: 30_000 });
      await expect(page.getByTestId('production-missing')).toHaveCount(0);
      await expect(page.getByTestId('sync-status')).not.toHaveText('Local');
      await expect(page.getByTestId('sync-panel')).toHaveCount(0);
      expect(await page.evaluate(async () => {
        const { libraryInUse } = await __noacgImport('/src/model/durableStore.ts');
        return libraryInUse();
      })).not.toBeNull();
      await testInfo.attach('production-after-sign-in', { body: await page.screenshot(), contentType: 'image/png' });
      // Made once: the note is spent, so a reload does not make a second one.
      await page.reload();
      await expect(page.getByTestId('production-name')).toHaveText('Carried Show', { timeout: 30_000 });
      expect(await page.evaluate(async () => {
        const { loadShows } = await __noacgImport('/src/model/shows.ts');
        return loadShows().filter((s: { name: string }) => s.name === 'Carried Show').length;
      })).toBe(1);
    } finally {
      await deleteAccountByEmail(admin, email);
    }
  });

  /** A signed-out production with two graphics and a renamed cue, opened; its id. */
  async function buildSignedOutProduction(page: Page, name: string): Promise<string> {
    await page.goto('/app');
    await dismissWizard(page);
    await awaitDurableReady(page);
    const id = await page.evaluate(async (n) => {
      const S = await __noacgImport('/src/model/shows.ts');
      const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
      const made = S.createShowNamed(n).id as string;
      for (const [i, title] of ['Guest name', 'Topic strap'].entries()) {
        const { error } = S.addGraphicToShow(made, { ...variantsFor('lower-third')[i].create({}), name: title });
        if (error) throw new Error(error);
      }
      const cue = S.loadShows().find((s: { id: string }) => s.id === made).cues[0];
      S.updateShowCue(made, cue.id, { label: 'Opening guest' });
      S.setShowLoudnessTarget(made, -16);
      // Place and size live on the production, applied at playout: never baked into a design.
      S.setGraphicAdjust(made, cue.sourceId, { x: 40 });
      S.setCueAdjust(made, cue.id, { scale: 1.2 });
      // What a package leaves out: a video cue with its server item, a shortcut, a typed value (#4116).
      const show = structuredClone(S.loadShows().find((s: { id: string }) => s.id === made));
      show.cues[0].hotkey = 'v';
      show.cues[1].typed = { v: 1, values: { score: 3 } };
      show.cues.push({ id: crypto.randomUUID(), source: 'playout', sourceId: 'clip-1', label: 'Opening video', values: {} });
      show.playoutItems = [{ id: 'clip-1', kind: 'media', name: 'OPENER', layer: 10 }];
      S.upsertShow(show);
      return made;
    }, name);
    await settleDurableWrites(page);
    await page.evaluate((showId) => { window.location.hash = `#/production/${showId}`; }, id);
    await expect(page.getByTestId('production-name')).toHaveText(name);
    return id;
  }

  /** What the open library holds of a production by name: its graphics, cues and settings. */
  const contentsOf = (page: Page, name: string) => page.evaluate(async (n) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const found = loadShows().filter((s: { name: string }) => s.name === n);
    type Adjust = { x?: number; scale?: number };
    return found.map((s: { graphics: { name: string; adjust?: Adjust }[]; cues?: { label: string; adjust?: Adjust; hotkey?: string; typed?: unknown }[]; playoutItems?: { name: string }[]; loudnessTarget?: number }) => ({
      graphics: s.graphics.map((g) => g.name),
      cues: (s.cues ?? []).map((c) => c.label),
      shortcuts: (s.cues ?? []).map((c) => c.hotkey ?? null),
      typed: s.cues?.[1]?.typed ?? null,
      videos: (s.playoutItems ?? []).map((i) => i.name),
      loudness: s.loudnessTarget ?? null,
      adjust: { graphic: s.graphics[0]?.adjust?.x ?? null, cue: s.cues?.[0]?.adjust?.scale ?? null },
    }));
  }, name);

  /** The signed-out workspace's productions, read from storage while an account's library is open. */
  const signedOutShows = (page: Page) => page.evaluate(() => new Promise<{ name: string }[]>((resolve, reject) => {
    const open = indexedDB.open('noacg-studio');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const read = open.result.transaction('kv', 'readonly').objectStore('kv').get('spx-gfx-shows');
      read.onsuccess = () => resolve(JSON.parse(String(read.result ?? '[]')) as { name: string }[]);
      read.onerror = () => reject(read.error);
    };
  }));
  const signedOutNames = async (page: Page) => (await signedOutShows(page)).map((s) => s.name);

  /** A throwaway account for one walk, deleted afterwards whatever happens. */
  async function withAccount(tag: string, walk: (email: string, password: string) => Promise<void>): Promise<void> {
    const admin = createClient(SUPABASE_URL, serviceRoleKey(), { auth: { persistSession: false } });
    const email = `e2e-${tag}@${E2E_EMAIL.split('@')[1] || 'noacg.local'}`;
    const password = `noacg-e2e-${tag}-pw`;
    await mintAccount(admin, email, password);
    try {
      await walk(email, password);
    } finally {
      await deleteAccountByEmail(admin, email);
    }
  }

  /** Fill and submit the sign-in dialog that is open. */
  async function signInOnCard(page: Page, email: string, password: string): Promise<void> {
    await page.locator('#auth-email').fill(email);
    await page.locator('#auth-pass').fill(password);
    await page.locator('.auth-card').getByRole('button', { name: 'Sign in', exact: true }).click();
  }

  test('signing in to bring a production that holds work moves that production into the account', async ({ page }, testInfo) => {
    test.skip(!haveServiceKey, 'needs SUPABASE_SERVICE_ROLE_KEY to make and delete the account it signs in to');
    // #2948: a production with work used to be left behind by a sign-in ("This production no longer
    // exists"). The chip now offers the move explicitly, and only this production moves.
    await withAccount('bring', async (email, password) => {
      const anonymous = await buildSignedOutProduction(page, 'Brought Show');
      const before = await contentsOf(page, 'Brought Show');
      expect(before).toEqual([{ graphics: ['Guest name', 'Topic strap'], cues: ['Opening guest', 'Topic strap', 'Opening video'], shortcuts: ['v', null, null], typed: { v: 1, values: { score: 3 } }, videos: ['OPENER'], loudness: -16, adjust: { graphic: 40, cue: 1.2 } }]);
      // Another production in the signed-out workspace, which must stay there.
      await page.evaluate(async () => { (await __noacgImport('/src/model/shows.ts')).createShowNamed('Left Behind'); });
      await settleDurableWrites(page);
      const original = (await signedOutShows(page)).find((s) => s.name === 'Brought Show');

      await page.getByTestId('sync-status').click();
      const action = page.getByTestId('sync-panel').getByTestId('sync-action');
      await expect(action).toHaveText('Sign in and bring this production');
      await testInfo.attach('bring-offered', { body: await page.screenshot(), contentType: 'image/png' });
      await action.click();
      const card = page.locator('.auth-card');
      await expect(card.getByTestId('auth-reason')).toContainText('moves into your account');
      await expect(card).toContainText('Your other local work stays on this browser');
      await signInOnCard(page, email, password);

      await expect(page).toHaveURL((url) => url.hash.startsWith('#/production/') && !url.hash.includes(anonymous), { timeout: 60_000 });
      await expect(page.getByTestId('production-name')).toHaveText('Brought Show', { timeout: 30_000 });
      await expect(page.getByTestId('production-missing')).toHaveCount(0);
      await expect(page.getByTestId('sync-status')).not.toHaveText('Local');
      expect(await contentsOf(page, 'Brought Show')).toEqual(before);
      expect(await contentsOf(page, 'Left Behind')).toEqual([]);
      await testInfo.attach('bring-landed', { body: await page.screenshot(), contentType: 'image/png' });

      // The signed-out copy is left as it was, beside the production that was not brought.
      expect(await signedOutNames(page)).toEqual(expect.arrayContaining(['Brought Show', 'Left Behind']));
      expect((await signedOutShows(page)).find((s) => s.name === 'Brought Show')).toEqual(original);
      // Spent: the copy is gone from the device, and a reload makes no second copy.
      expect(await page.evaluate(async () => (await __noacgImport('/src/model/durableStore.ts')).readBringSlot())).toBeNull();
      await page.reload();
      await expect(page.getByTestId('production-name')).toHaveText('Brought Show', { timeout: 30_000 });
      expect((await contentsOf(page, 'Brought Show')).length).toBe(1);
    });
  });

  test('closing the sign-in a bring opened forgets it, so a plain sign-in brings nothing', async ({ page }) => {
    test.skip(!haveServiceKey, 'needs SUPABASE_SERVICE_ROLE_KEY to make and delete the account it signs in to');
    await withAccount('bring-closed', async (email, password) => {
      await buildSignedOutProduction(page, 'Kept Here');
      await page.getByTestId('sync-status').click();
      await page.getByTestId('sync-panel').getByTestId('sync-action').click();
      const card = page.locator('.auth-card');
      await expect(card).toBeVisible();
      await card.locator('.gallery-close').click();
      await expect(card).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => sessionStorage.getItem('noacg-sign-in-bring'))).toBeNull();

      await signInOnHome(page, email, password);
      expect(await contentsOf(page, 'Kept Here')).toEqual([]);
      expect(await signedOutNames(page)).toContain('Kept Here');
    });
  });

  test('pressing Publish while signed out brings the production into the account and publishes it there', async ({ page }) => {
    test.skip(!haveServiceKey, 'needs SUPABASE_SERVICE_ROLE_KEY to make and delete the account it signs in to');
    test.setTimeout(120_000);
    await withAccount('bring-publish', async (email, password) => {
      const anonymous = await buildSignedOutProduction(page, 'Published After Move');
      // A shared value as it runs, which is not the seed on the record (#4048).
      await page.evaluate(async (id) => (await __noacgImport('/src/model/productionState.ts')).saveLiveData(id, { guest: { name: 'Typed signed out' } }), anonymous);
      await page.reload();
      await page.getByTestId('production-publish').click();
      await expect(page.locator('.auth-card').getByTestId('auth-reason')).toContainText('moves into your account and publishes');
      await signInOnCard(page, email, password);

      await expect(page).toHaveURL((url) => url.hash.startsWith('#/production/') && !url.hash.includes(anonymous), { timeout: 60_000 });
      await expect(page.getByTestId('production-name')).toHaveText('Published After Move', { timeout: 30_000 });
      await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'true', { timeout: 60_000 });
      const started = await page.evaluate(async () => {
        const sb = (await (await __noacgImport('/src/backend/supabase.ts')).getSupabase())!;
        const id = location.hash.split('/')[2];
        return (await sb.from('control_shows').select('data').eq('id', id).single()).data?.data;
      });
      expect(started, 'the first publish starts from what the signed-out page held').toEqual({ guest: { name: 'Typed signed out' } });
      await unpublishForCleanup(page);
    });
  });
});
