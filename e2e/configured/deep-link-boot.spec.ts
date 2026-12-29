// A graphic or production link opened cold asks the cloud through this one lookup.
// covers: src/backend/graphicWhenSynced.ts, src/backend/syncController.ts, src/components/home/useProductionLookup.ts

import { test, expect } from '@playwright/test';
import { dismissWizard, E2E_EMAIL, E2E_PASSWORD, haveCreds, settleSync, signIn, wipeMyGraphics } from './_helpers';

// THE DEEP LINK, AT BOOT (docs/AGENT_SAVE.md). `noacg save` prints
// `<origin>/app#/graphic/<id>` and promises it opens the graphic at once. The link is a boot
// input like any other, and a boot that cannot resolve it immediately used to REPLACE it with
// `#/home` - so the address, the only copy of it the reader was given, was gone a second after
// they clicked.
//
// Since 2026-09-24 the link opens that graphic's CONTROL page, because the old code editor it
// used to open is closed (e2e/no-old-editor.spec.ts). The address becomes `#/control/<id>`: the
// graphic's id is what must survive, and it does, in the control page's own route.
//
// WHY THIS FILE EXISTS RATHER THAN ONE MORE ASSERTION IN agent-access.spec.ts. That spec's step 4
// walks the same link and passes, and passed on the day production was measured failing it: it
// runs against a LOCAL DEV SERVER (playwright.live.config.ts) where the pull answers in
// milliseconds and a session is always warm, so it only ever exercised the lucky half of a race.
// The three tests below are built the other way round - each one MAKES the condition it is about:
//
//   1. no session at all, which is the state that can never resolve an id (tagged @production so
//      playwright.production.config.ts can run this one against https://noacg.studio itself,
//      where it needs no test account and deploy-verify.yml runs it on every deployment);
//   2. a real record, a browser that has not pulled it, and the cloud deliberately slowed - a
//      classroom on shared WiFi, supplied on purpose rather than hoped for;
//   3. the seam the defect lived in, on its own: a sync asked for while one is running.
//
// Measured on https://noacg.studio 2026-09-16. (1) failed every time, in 846 ms, for a record
// that existed perfectly well in the account. (2) did not reproduce on its own in four runs: the
// test account's library had shrunk since the 2026-09-10 report, so its whole pull now answers in
// about 300 ms where that report measured 5.0 s, and the window the coalescing return opened is
// exactly that long. A test that waits for a slow pull to happen is a test that stops testing the
// day the server gets quicker - so the delay here is APPLIED, not hoped for.

/** An id this account cannot have. The link's ADDRESS is the subject, not the record. */
const ABSENT_ID = '00000000-0000-4000-8000-0000000000de';

/**
 * How long every cloud read is held up in the slow-pull test. It COMPOUNDS, and by an amount the
 * test does not control: a pass lists the cloud first and then fetches each record it decides to
 * pull, so the wait is this delay times the number of round trips that pass needs. Four seconds
 * is already a twelve-second answer for the smallest case - far outside any window a boot could
 * win by luck - and the poll budget below is eight of them plus half a minute, which is room for
 * a library several records deeper than the one this account carries.
 */
const PULL_DELAY_MS = 4_000;

test.describe('deep-link boot', () => {
  test('a signed-out deep link keeps its address @production', async ({ page }) => {
    // NOT SIGNED IN is not the same as NOT THERE. The record behind a printed link usually
    // exists perfectly well - in the account this browser has never signed into - so the only
    // honest answer is to keep the address and ask. Replacing it with `#/home` destroys the one
    // copy of it the reader has, and no later sign-in can bring it back.
    await page.goto(`/app#/graphic/${ABSENT_ID}`);

    // The control page's own answer to "who are you": it asks for a sign-in. Waiting for it
    // rather than for a stopwatch is what makes this test deterministic - it is the first moment
    // the lookup has finished deciding.
    await expect(page.getByTestId('control-lookup')).toContainText('Sign in to open this panel', { timeout: 30_000 });
    expect(await page.evaluate(() => location.hash)).toBe(`#/control/${ABSENT_ID}`);

    // And it must still be there afterwards: the failure being pinned was a REPLACEMENT that
    // arrived late (846 ms on production), so an assertion that only looks early would miss it.
    await page.waitForTimeout(3_000);
    expect(await page.evaluate(() => location.hash)).toBe(`#/control/${ABSENT_ID}`);
  });

  test('a signed-out production link asks for a sign-in rather than calling it gone @production', async ({ page }) => {
    // `noacg save --production` prints `#/production/<id>`, reached cold exactly like a graphic
    // link. Signed out, the honest answer is the account's door, never "no longer exists".
    await page.goto(`/app#/production/${ABSENT_ID}`);
    const prompt = page.getByTestId('production-page').getByTestId('signin-prompt');
    await expect(prompt).toContainText('Sign in to open this production', { timeout: 30_000 });
    await expect(page.getByTestId('production-missing')).toHaveCount(0);
    expect(await page.evaluate(() => location.hash)).toBe(`#/production/${ABSENT_ID}`);
  });

  test('a production link opened before its maker has saved it opens by itself (#4840)', async ({ browser, page }) => {
    test.skip(!haveCreds, 'needs E2E_EMAIL/E2E_PASSWORD');
    test.setTimeout(180_000);
    const name = `Early link E2E ${Date.now()}`;
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const elsewhere = await browser.newContext();
    const other = await elsewhere.newPage();
    try {
      await signIn(other);
      await dismissWizard(other);
      await settleSync(other);
      await signIn(page);
      await dismissWizard(page);
      await settleSync(page);
      // The maker's saves are held: a slow connection, or simply a link opened at once.
      await other.route(/\/rest\/v1\/documents(?:\?|$)/, async (route) => {
        if (route.request().method() !== 'GET') await held;
        await route.continue().catch(() => undefined);
      });
      const id = await other.evaluate(async (n) => {
        const { createShowNamedChecked } = await __noacgImport('/src/model/shows.ts');
        const { show, error } = createShowNamedChecked(n);
        if (error) throw new Error(error);
        return show.id;
      }, name);

      // Watched from the first frame: the first "no" is never said, only the second.
      await page.evaluate(() => {
        const at = window as { __saidMissing?: number; __asked?: number };
        new MutationObserver(() => {
          if (at.__saidMissing === undefined && document.querySelector('[data-testid="production-missing"]')) at.__saidMissing = Date.now();
        }).observe(document.body, { childList: true, subtree: true });
        at.__asked = Date.now();
      });
      await page.evaluate((to) => { window.location.hash = `#/production/${to}`; }, id);
      await expect(page.getByTestId('production-loading')).toBeVisible();
      await expect(page.getByTestId('production-missing')).toBeVisible({ timeout: 30_000 });
      const saidAfter = await page.evaluate(() => {
        const at = window as { __saidMissing?: number; __asked?: number };
        return at.__saidMissing! - at.__asked!;
      });
      expect.soft(saidAfter, 'said only after it was asked a second time').toBeGreaterThan(2_000);

      // Saved now. Nobody reloads, clicks or leaves the page.
      release();
      await expect(page.locator('.pd-name')).toHaveText(name, { timeout: 60_000 });
      await expect(page.getByTestId('production-missing')).toHaveCount(0);
    } finally {
      release();
      await other.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => undefined);
      await other
        .evaluate(async (n) => {
          const { deleteShow, loadShows } = await __noacgImport('/src/model/shows.ts');
          const { syncNow } = await __noacgImport('/src/backend/syncController.ts');
          await syncNow();
          const show = loadShows().find((s) => s.name === n);
          if (show) deleteShow(show.id);
          await syncNow();
        }, name)
        .catch(() => undefined);
      await elsewhere.close();
    }
  });

  test('a production link opens once signed in from it, and an absent one names only the account', async ({ browser, page }) => {
    test.skip(!haveCreds, 'needs E2E_EMAIL/E2E_PASSWORD');
    test.setTimeout(180_000);
    const name = `Production link E2E ${Date.now()}`;

    // Made somewhere else - the CLI, another machine - so the reader's browser has never held it.
    const elsewhere = await browser.newContext();
    const other = await elsewhere.newPage();
    try {
      await signIn(other);
      await dismissWizard(other);
      await settleSync(other);
      const id = await other.evaluate(async (n) => {
        const { createShowNamedChecked } = await __noacgImport('/src/model/shows.ts');
        const { syncNow } = await __noacgImport('/src/backend/syncController.ts');
        const { show, error } = createShowNamedChecked(n);
        if (error) throw new Error(error);
        await syncNow();
        return show.id;
      }, name);

      // Signed out on the link: the prompt, and its own Sign in opens the production.
      await page.goto(`/app#/production/${id}`);
      const prompt = page.getByTestId('production-page').getByTestId('signin-prompt');
      await expect(prompt).toBeVisible({ timeout: 30_000 });
      await prompt.getByRole('button', { name: 'Sign in', exact: true }).click();
      await page.locator('#auth-email').fill(E2E_EMAIL);
      await page.locator('#auth-pass').fill(E2E_PASSWORD);
      await page.locator('.auth-card').getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(page.locator('.pd-name')).toHaveText(name, { timeout: 60_000 });
      expect(await page.evaluate(() => location.hash)).toBe(`#/production/${id}`);

      // Signed in, and the id is in no account this reader has: not found, saying which account
      // is signed in and nothing about any production.
      await page.goto(`/app#/production/${ABSENT_ID}`);
      await expect(page.getByTestId('production-missing')).toBeVisible({ timeout: 60_000 });
      await expect(page.getByTestId('signin-prompt')).toHaveCount(0);
      await expect(page.getByTestId('production-missing-account')).toHaveText(`You are signed in as ${E2E_EMAIL}.`);
    } finally {
      await other
        .evaluate(async (n) => {
          const { deleteShow, loadShows } = await __noacgImport('/src/model/shows.ts');
          const { syncNow } = await __noacgImport('/src/backend/syncController.ts');
          await syncNow();
          for (const s of loadShows()) if (s.name === n) deleteShow(s.id);
          await syncNow();
        }, name)
        .catch(() => undefined);
      await elsewhere.close();
    }
  });

  test('a graphic saved elsewhere opens on its link, however slow the pull', async ({ browser, page }) => {
    test.skip(!haveCreds, 'needs E2E_EMAIL/E2E_PASSWORD');
    test.setTimeout(180_000);

    // THE READER'S BROWSER FIRST, settled: its library is complete as of now, which is what
    // makes the record that follows genuinely absent from it rather than merely late.
    await signIn(page);
    await dismissWizard(page); // signIn leaves the wizard open; the sync chip is underneath it
    await settleSync(page);

    // Somewhere else entirely - an agent's `noacg save`, or the same person's other machine -
    // a graphic appears in the account. A second context is the honest stand-in: it shares the
    // cloud and nothing else.
    const elsewhere = await browser.newContext();
    const other = await elsewhere.newPage();
    try {
      await signIn(other);
      await dismissWizard(other);
      await settleSync(other);
      const id = await other.evaluate(async () => {
        const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
        const { createGraphic } = await __noacgImport('/src/model/library.ts');
        const { syncNow } = await __noacgImport('/src/backend/syncController.ts');
        const template = variantsFor('lower-third')[0].create({});
        const { doc } = createGraphic({ ...template, name: 'Deep link E2E' }, { name: 'Deep link E2E' });
        await syncNow();
        return doc.id;
      });
      expect(id).toMatch(/[0-9a-f-]{36}/);

      // THE LINK, opened as a full document load in a new tab of the reader's session - the
      // shape a person performs - with every cloud read held back. The app must WAIT for the
      // answer it asked for. Before this fix it asked and then read the reply it had not waited
      // for, which is a miss, which was a redirect to Home.
      const link = await page.context().newPage();
      await link.route(/\/rest\/v1\/documents/, async (route) => {
        if (route.request().method() === 'GET') await new Promise((r) => setTimeout(r, PULL_DELAY_MS));
        await route.continue();
      });
      await link.goto(`/app#/graphic/${id}`);
      // ONE POLL FOR BOTH ANSWERS, so a failure says which of them went wrong rather than only
      // that something did: the address, and whether the control page found the graphic. The
      // control page opens the record without replacing the working document, so there is no
      // unsaved-changes guard on this road any more.
      await expect
        .poll(
          () =>
            link.evaluate(() => ({
              hash: location.hash,
              found: !!document.querySelector('[data-testid="graphic-control-page"]'),
            })),
          { timeout: PULL_DELAY_MS * 8 + 30_000 },
        )
        .toEqual({ hash: `#/control/${id}`, found: true });
      await expect(link.locator('.tpl-name')).toContainText('Deep link E2E');
      await link.close();
    } finally {
      await wipeMyGraphics(other).catch(() => undefined);
      await elsewhere.close();
      await wipeMyGraphics(page).catch(() => undefined);
    }
  });

  test('a sync asked for during a pass waits for one that can see the new data', async ({ page }) => {
    test.skip(!haveCreds, 'needs E2E_EMAIL/E2E_PASSWORD');

    // THE SEAM THE DEFECT LIVED IN, pinned on its own. `syncNow()` coalesces - a second caller
    // during a running pass does not start a third - and it used to express that by returning an
    // ALREADY-RESOLVED promise. Every caller that wrote `await syncNow()` then looked again was
    // reading the library it had before it asked. Holding the cloud for two seconds makes the
    // difference impossible to miss: before the fix the second call returned in about a
    // millisecond, after it the call waits for a pass that started after it.
    await signIn(page);
    await dismissWizard(page);
    await settleSync(page);
    await page.route(/\/rest\/v1\/documents/, async (route) => {
      if (route.request().method() === 'GET') await new Promise((r) => setTimeout(r, 2_000));
      await route.continue();
    });
    const waited = await page.evaluate(async () => {
      const { syncNow } = await __noacgImport('/src/backend/syncController.ts');
      const first = syncNow(); // a pass is now in flight
      await new Promise((r) => setTimeout(r, 100));
      const started = performance.now();
      await syncNow(); // the caller this test is about
      const ms = performance.now() - started;
      await first;
      return ms;
    });
    expect(waited).toBeGreaterThan(1_000);
  });

  test('an absent production is answered by its completed pass while unrelated writes remain pending', async ({ page }) => {
    test.skip(!haveCreds, 'needs E2E_EMAIL/E2E_PASSWORD');
    test.setTimeout(180_000);
    await signIn(page);
    await dismissWizard(page);
    await settleSync(page);
    const name = `Pending-completion E2E ${Date.now()}`;
    const writes: Array<{ after: string }> = [];
    // The same two real writes that reproduced the original 60-second failure. Each is made
    // AFTER its pass began listing shows, so completing that pass leaves a newer revision owed.
    // Responses remain genuine; neither the lookup nor the cloud reply is replaced.
    await page.route(/\/rest\/v1\/documents(?:\?|$)/, async route => {
      const url = new URL(route.request().url());
      if (route.request().method() === 'GET' && page.url().endsWith(`#/production/${ABSENT_ID}`) &&
          url.searchParams.get('kind') === 'eq.show' &&
          url.searchParams.get('select')?.includes('body_updated_at') && writes.length < 2) {
        const fact = await page.evaluate(async ({ name, index }) => {
          const { createShowNamedChecked } = await __noacgImport('/src/model/shows.ts');
          const { getSyncState } = await __noacgImport('/src/backend/syncController.ts');
          const { error } = createShowNamedChecked(`${name} ${index}`);
          if (error) throw new Error(error);
          await new Promise(resolve => setTimeout(resolve));
          return { after: getSyncState().phase };
        }, { name, index: writes.length });
        writes.push(fact);
      }
      await route.continue();
    });
    try {
      await page.goto(`/app#/production/${ABSENT_ID}`);
      // This budget excludes the unchanged 60-second fallback: two completed reads must answer (#4840).
      await expect(page.getByTestId('production-missing')).toBeVisible({ timeout: 10_000 });
      await expect.poll(() => writes.length).toBe(2);
      expect(writes).toEqual([{ after: 'pending' }, { after: 'pending' }]);
      await expect(page.getByTestId('production-missing-account')).toHaveText(`You are signed in as ${E2E_EMAIL}.`);
      await expect(page.getByTestId('signin-prompt')).toHaveCount(0);
    } finally {
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await page.evaluate(async name => {
        const { deleteShow, loadShows } = await __noacgImport('/src/model/shows.ts');
        const { syncNow } = await __noacgImport('/src/backend/syncController.ts');
        for (const show of loadShows()) if (show.name.startsWith(name)) deleteShow(show.id);
        await syncNow();
      }, name).catch(() => undefined);
    }
  });
});
