import { expect, type Page } from '@playwright/test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { assertConfiguredTarget } from '../../scripts/configured-target.mjs';
import { finishIntoNewEditor, startNewProject, typeNames } from '../_create';
import { chooseType, pickDesign } from '../_browse';

// Shared setup for the configured-mode (authenticated) community specs. Credentials come from env so
// the public repo carries no secrets; `haveCreds` gates the whole suite off when they're unset.

export const E2E_EMAIL = process.env.E2E_EMAIL ?? '';
export const E2E_PASSWORD = process.env.E2E_PASSWORD ?? '';
export const haveCreds = Boolean(E2E_EMAIL && E2E_PASSWORD);

/** A SECOND account, for the walks that need two people: a teammate joining a team the first
 *  account made (teams.spec.ts). Optional - the specs that need it skip without it. */
export const E2E_TEAMMATE_EMAIL = process.env.E2E_TEAMMATE_EMAIL ?? '';
export const E2E_TEAMMATE_PASSWORD = process.env.E2E_TEAMMATE_PASSWORD ?? '';
export const haveTeammateCreds = Boolean(E2E_TEAMMATE_EMAIL && E2E_TEAMMATE_PASSWORD);

/** What an output page says about itself on its live topic (src/output/main.ts `__noacgLive`). */
export type ReadyWindow = {
  __noacgLive?: {
    presence: () => string;
    entry: () => { log: boolean | null };
    ready: () => { n: number; of: number; v: { n: number; h: string } | null; is: { k: string; g?: string; d?: string }[] };
    summary: () => { rx: Record<string, number> };
  };
};
/**
 * An output page's own READY answer, or null before it has one. Also null while the page is
 * RELOADING: an output moves onto a newer version by reloading itself (src/output/prepare.ts), and
 * `expect.poll` gives up on the first thrown error, so a read inside that reload must not throw.
 */
export const readyOf = (air: Page) => air.evaluate(() => (window as ReadyWindow).__noacgLive?.ready() ?? null).catch(() => null);
/** Renderer commands an output page has received so far, on any road, duplicates included. */
export const receivedOf = (air: Page) =>
  air.evaluate(() => Object.values((window as ReadyWindow).__noacgLive?.summary().rx ?? {}).reduce((a, b) => a + b, 0));

/**
 * Unpublish the open production for a spec's own cleanup. The operator UI has no Unpublish
 * (docs/work-specs/playout-workflow-simplification AC-8: deleting a production still unpublishes),
 * so this calls the same model and hosted-control functions the old button did, then reloads the
 * page so it reads the unpublished record.
 */
export async function unpublishForCleanup(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const id = /#\/production\/([^/?#]+)/.exec(location.hash)?.[1];
    if (!id) throw new Error('unpublishForCleanup: not on a production page');
    const { unpublishControlShow } = await __noacgImport('/src/control/hostedControl.ts');
    const S = await __noacgImport('/src/model/shows.ts');
    await unpublishControlShow(id);
    S.setShowHostedSlug(id, undefined);
    S.setShowOutputSlug(id, undefined);
    await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
  });
  await page.reload();
  await page.getByTestId('production-page').waitFor();
}

// THE ADMIN KEY IS HANDED OUT, NOT EXPORTED (issues #2495, #2504). It ignores every row-level rule,
// so `serviceRoleKey()` checks the backend each time a spec takes the key. `ownBackendUrl()` does the
// same for a client built on the public key, and the sign-ins below check before they type an
// account's password. `e2e/_configured-guard.ts` has already refused a run whose backend is not one
// it owns; this repeats the check because a spec file can also be reached without that globalSetup,
// through another config.
//
// The check runs on USE, never when this module loads: Playwright loads every spec file to resolve
// a `grep`, and playwright.production.config.ts shares this folder without touching a backend. So
// never call either accessor at module scope or in a skip condition: read `haveServiceKey` and
// `SUPABASE_URL` there. The rules are in scripts/configured-target.mjs.
const refuseForeignBackend = () => assertConfiguredTarget(process.env, 'a configured spec');

/** Is an admin key set? For skip conditions only; it says nothing about which backend it is for. */
export const haveServiceKey = Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY);

/** The admin key, for a backend this run owns. Throws on any other backend, and when no key is set. */
export function serviceRoleKey(): string {
  refuseForeignBackend();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY is unset, and this configured spec needs it.');
  return key;
}

export const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';

/** The backend's URL for a client built without the admin key. Throws unless this run owns it. */
export function ownBackendUrl(): string {
  refuseForeignBackend();
  return SUPABASE_URL;
}

/**
 * Close the creation wizard and WAIT until it is gone.
 *
 * Every live spec that wants the topbar underneath used to press Escape and carry on. Two ways
 * that goes wrong, and both were seen in the 2026-08-08 runs: pressed at the moment of
 * navigation it lands before the modal mounts, and even pressed after `toBeVisible` it
 * occasionally does not take - either way the full-screen backdrop is still there, swallowing
 * the click that follows, and the failure reads as "Sign in is broken" or "the Feedback button
 * is unclickable". Its own ✕ is deterministic, and asserting the modal is HIDDEN is what makes
 * the next click safe.
 */
export async function dismissWizard(page: Page): Promise<void> {
  const modal = page.locator('.wz-modal');
  await expect(modal).toBeVisible();
  await page.locator('.wz-modal .gallery-close').click();
  await expect(modal).toBeHidden();
}

export interface ProductionPageOptions {
  /** Runs on the new page before it opens the production: routes, init scripts, request counters. */
  prepare?: (page: Page) => Promise<void>;
  /** Wait until the page shows the production published (`data-started`); default true. */
  started?: boolean;
}

/** A production page in the given page's own browser: a new tab on `#/production/<id>`. */
export async function openProductionTab(page: Page, showId: string, { prepare, started = true }: ProductionPageOptions = {}): Promise<Page> {
  const tab = await page.context().newPage();
  await prepare?.(tab);
  await tab.goto(`/app#/production/${encodeURIComponent(showId)}`);
  await expect(tab.getByTestId('production-page')).toBeVisible({ timeout: 60_000 });
  if (started) await expect(tab.getByTestId('production-status')).toHaveAttribute('data-started', 'true', { timeout: 60_000 });
  return tab;
}

/** A second operator on the same production, as a second device: a browser of its own with no
 *  local copy of anything, signed in to the same account, opening `#/production/<id>`. The "other
 *  screen" of a multi-operator walk (docs/work-specs/retire-hosted-control/spec.md C5). Closing
 *  the page closes its browser. */
export async function openSecondProductionPage(page: Page, showId: string, options: ProductionPageOptions = {}): Promise<Page> {
  const browser = page.context().browser();
  if (!browser) throw new Error('openSecondProductionPage needs a page from a launched browser');
  const device = await browser.newContext();
  const home = await device.newPage();
  await signIn(home);
  const second = await openProductionTab(home, showId, options);
  await home.close();
  // Awaited with the page: a browser still closing as the next test begins fails that test in 0 ms, because
  // trace recording starts in every open one.
  second.close = () => device.close();
  return second;
}

/** Sign in with email + password via Home's topbar dialog (Era 5.6, no wall; fresh Playwright
 *  contexts have no persisted session). Leaves the wizard OPEN afterwards, the same state a
 *  fresh load presents, so createGraphicInEditor can run directly. There is no Advanced mode to switch on
 *  any more (owner, 2026-09-24): the sign-in lives on Home, which every boot reaches. */
export async function signIn(page: Page): Promise<void> {
  await signInAs(page, E2E_EMAIL, E2E_PASSWORD);
}

/** `signIn` with named credentials - the second account of a two-person walk. */
export async function signInAs(page: Page, account: string, password: string): Promise<void> {
  refuseForeignBackend();
  await page.goto('/app');
  typeNames(page);
  // The startup wizard covers the topbar — close it to reach the Sign in button.
  await dismissWizard(page);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const email = page.locator('#auth-email');
  await email.waitFor({ state: 'visible', timeout: 15_000 });
  await email.fill(account);
  await page.locator('#auth-pass').fill(password);
  await page.locator('.auth-card').getByRole('button', { name: 'Sign in', exact: true }).click();
  // The dialog closes itself on session; the account appears in the topbar.
  await expect(page.locator('.auth-status')).toBeVisible({ timeout: 20_000 });
  // Restore the state downstream helpers expect (wizard open, as on a fresh load).
  await startNewProject(page);
}

/** Sign in through the Home topbar's own Sign in button, as a person at the computer would.
 *  Signing in may RELOAD the page onto the account's library (an account this browser has seen
 *  before); both paths end with the profile button showing. By default it then waits for the
 *  first sync to settle; `settle: false` leaves that pass running, for a spec that watches it. */
export async function signInOnHome(page: Page, email: string, password: string, { settle = true } = {}): Promise<void> {
  refuseForeignBackend();
  await page.goto('/app#/home');
  await expect(page.getByTestId('home-page')).toBeVisible();
  await expect(page.getByTestId('auth-state')).toHaveText('Not signed in');
  await page.locator('.auth-signin').click();
  await page.locator('#auth-email').fill(email);
  await page.locator('#auth-pass').fill(password);
  await page.locator('.auth-card').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.locator('.auth-status')).toBeVisible({ timeout: 20_000 });
  if (settle) await settleSync(page);
}

/** Mint a throwaway account through the admin API and return its id. A leftover from a run that
 *  died before its cleanup is deleted first, so every run starts the account with an empty cloud.
 *  Deleting the account later takes its documents with it (`on delete cascade`). */
export async function mintAccount(admin: SupabaseClient, email: string, password: string): Promise<string> {
  await deleteAccountByEmail(admin, email);
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw new Error(`could not create ${email}: ${error.message}`);
  return data.user.id;
}

/** Delete the account with this address, if there is one. Throws when it cannot, so a leftover
 *  is reported where it happened rather than as a later sign-up's "already registered". */
export async function deleteAccountByEmail(admin: SupabaseClient, email: string): Promise<void> {
  // One page large enough for any test project; the default page of 50 could hide the user.
  const { data: list, error: listError } = await admin.auth.admin.listUsers({ perPage: 1000 });
  if (listError) throw new Error(`could not list users: ${listError.message}`);
  const account = list.users.find((u) => u.email === email);
  if (!account) return;
  const { error } = await admin.auth.admin.deleteUser(account.id);
  if (error) throw new Error(`could not delete ${email}: ${error.message}`);
}

/** Create a graphic through the wizard (which opens on load) and land in the NEW editor through
 *  Finish's "Edit this graphic" - the working document then holds it, and the editor's header
 *  carries the save controls. */
export async function createGraphicInEditor(page: Page, category: string, variant: string): Promise<void> {
  await expect(page.locator('.wz-modal')).toBeVisible();
  await page.locator('[data-entry="template"]').click();
  await chooseType(page, category);
  await pickDesign(page, variant);
  await finishIntoNewEditor(page);
}

/** Drop a screenshot of a signed-in surface into test-results/signed-in/. These surfaces render
 *  NOTHING offline, so the shots are the only way to review how they actually look. */
export async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: `test-results/signed-in/${name}.png` });
}

/** Wait for the sign-in sync pass to finish, so a spec that reads or wipes the account's cloud
 *  data sees a settled library rather than one still being pulled in. Signing in IS a sync
 *  trigger (backend/syncController.ts), which is why this is reachable at all. */
export async function settleSync(page: Page): Promise<void> {
  await expect(page.locator('.sync-status.sync-synced')).toBeVisible({ timeout: 30_000 });
}

/** Delete every saved graphic in the account's library and push the tombstones. The library
 *  SYNCS, so without this each live run would leave another "Hairline" in the cloud for the next
 *  one to pull back down — and specs that address a saved row by name would go ambiguous. */
export async function wipeMyGraphics(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const { loadGraphics, deleteGraphic } = await __noacgImport('/src/model/library.ts');
    for (const g of loadGraphics()) deleteGraphic(g.id);
    const { syncNow } = await __noacgImport('/src/backend/syncController.ts');
    await syncNow();
  });
}

/**
 * Publish nothing behind us. The test account is shared by every spec in this suite, and a
 * production left published still holds its reserved control and output addresses on the next run
 * (migration 0040), so a walk that publishes has to unpublish before it exits and before it
 * starts.
 *
 * It lives here because several configured specs need it and each had grown its own copy. The
 * older copy in `playout-both-roads` is identical and should collapse onto this one the next time either file is touched for a reason of its own.
 */
export async function clearPublishedShows(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const { loadShows, deleteShow } = await __noacgImport('/src/model/shows.ts');
    const { unpublishControlShow } = await __noacgImport('/src/control/hostedControl.ts');
    for (const s of loadShows()) {
      if (s.hostedSlug || s.outputSlug) await unpublishControlShow(s.id).catch(() => {});
      deleteShow(s.id);
    }
    const { syncNow } = await __noacgImport('/src/backend/syncController.ts');
    await syncNow();
  });
}

/**
 * WATCH A HOSTED OPERATOR PAGE'S READS OF THE LOG, so a press can wait until the page is level.
 *
 * While the page reads the numbered log's tail (on joining, and on each poll) its own presses take
 * the durable road and leave its monitor alone (hostedControl.ts `recovering`): the chip does not
 * say "on air" and Out stays disabled until the server answers the Take. A spec that holds that
 * answer and presses as the page comes up can land inside the join's read. Against a local stack
 * the read takes a millisecond and never caught a press; against hosted staging it takes about
 * 200 ms and caught two (issue #902).
 *
 * Level means: one read answered, none open, and none for LEVEL_QUIET_MS, because a walk that
 * pages or is asked again starts its next read right after the last answer. It watches the
 * numbered log only, so the page must be on protocol 2 (migration 0071).
 *
 * THE READS ARE COUNTED INSIDE THE PAGE, at its own `fetch`, not from Playwright's request events.
 * On a CI runner Playwright emitted no `request` event for the page's join read in about one run
 * in five, although Chromium sent its own network event and the page had its answer; the
 * watcher then saw no read and waited out its 30 s, which is also the page's poll period
 * (issue #1805: every quarantine entry of late-send-abandoned was this). The page's fetch is the
 * read itself, so it cannot be missed.
 *
 * Await it before the page's `goto` (the counter is installed in each document the page loads);
 * await the returned function before a press that needs the page's own monitor to move at once.
 */
export async function watchLogReads(page: Page): Promise<() => Promise<void>> {
  const LEVEL_QUIET_MS = 300;
  await page.addInitScript(() => {
    const reads = { answered: 0, open: 0, lastClosed: 0 };
    (window as unknown as { __noacgLogReads: typeof reads }).__noacgLogReads = reads;
    const pageFetch = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (!/\/rpc\/control_tail_seq\b/.test(url)) return pageFetch(input, init);
      reads.open += 1;
      const close = (answered: boolean) => {
        reads.open -= 1;
        reads.lastClosed = performance.now();
        if (answered) reads.answered += 1;
      };
      try {
        const response = await pageFetch(input, init);
        // Closed when the whole answer has arrived, as Playwright's `requestfinished` was: any
        // status the server sent counts as answered, a read that broke off does not.
        response.clone().arrayBuffer().then(() => close(true), () => close(false));
        return response;
      } catch (error) {
        close(false);
        throw error;
      }
    };
  });
  return () =>
    expect
      .poll(
        () =>
          page.evaluate((quietMs) => {
            const r = (window as unknown as { __noacgLogReads?: { answered: number; open: number; lastClosed: number } }).__noacgLogReads;
            return !!r && r.answered > 0 && r.open === 0 && performance.now() - r.lastClosed >= quietMs;
          }, LEVEL_QUIET_MS),
        { message: 'the operator page has read the log and is not reading it now', timeout: 30_000 },
      )
      .toBe(true);
}

/**
 * The output renderer's own count of the DURABLE rows it has applied, off its `&debug=1` overlay.
 *
 * The overlay is the only thing that page ever says out loud, and `last row` is written from the
 * durable row's own id - a broadcast carries no id and never touches it. So this number answers
 * "was it RECORDED?", which is a different question from what is on screen, and the two together
 * are what tell a forged command apart from a real one.
 */
export async function lastAppliedRow(air: Page): Promise<number> {
  const text = await air.locator('pre').textContent();
  const m = /last row: (\d+)/.exec(text ?? '');
  return m ? Number(m[1]) : 0;
}
