// CONFIGURED TRIGGERS: a change to a path below prints "also run npm run test:e2e:live:queued"
// (scripts/e2e-lists.mjs). Only a real backend puts two people on one published production.
//
// OPERATOR DASHBOARDS ON A PUBLISHED TEAM PRODUCTION (docs/work-specs/operator-dashboards/spec.md):
// one member arranges a dashboard, a teammate in another browser presses its keys, the output follows,
// and both see one live state. Each keeps their own view of the page.
// covers: src/components/home/Dashboard.tsx, src/control/dashboard.ts, src/model/dashboardView.ts

import { test, expect, type Page } from '@playwright/test';
import { installDoor } from '../_door';
import { publishProduction } from '../_publish';
import { openProduction, isLocalStack } from './_five';
import { shutStatusPanel } from './_panel';
import { clearPublishedShows, dismissWizard, E2E_TEAMMATE_EMAIL, E2E_TEAMMATE_PASSWORD, haveCreds, haveTeammateCreds, shot, signIn, signInAs } from './_helpers';

test.skip(!haveCreds || !haveTeammateCreds || !isLocalStack(), 'needs a local stack and both test accounts');

const key = (page: Page, name: string) => page.getByTestId('dashboard').locator('.pd-key').filter({ has: page.locator('.pd-key-name', { hasText: name }) });
const press = async (page: Page, name: string) => {
  await page.waitForTimeout(750); // a key ignores a press right after its action changed
  await key(page, name).getByTestId('dashboard-key').click();
};
const live = (page: Page, name: string, on = true) =>
  on ? expect(key(page, name)).toHaveAttribute('data-live', 'true', { timeout: 20_000 }) : expect(key(page, name)).not.toHaveAttribute('data-live', 'true', { timeout: 20_000 });

test('one member arranges a dashboard, a teammate runs the show from it, and both see the same air', async ({ page: owner, browser }) => {
  test.setTimeout(180_000);
  await installDoor(owner.context());
  await signIn(owner);
  await dismissWizard(owner).catch(() => undefined);
  await clearPublishedShows(owner);
  await owner.goto('/app#/home');
  await expect(owner.getByTestId('home-page')).toBeVisible({ timeout: 30_000 });
  const made = await owner.evaluate(async () => {
    const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
    const m = await __noacgImport('/src/model/shows.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const { createTeam } = await __noacgImport('/src/backend/teams.ts');
    const { moveProductionToTeam } = await __noacgImport('/src/backend/teamProductions.ts');
    const { show } = m.createShowNamedChecked(`Dashboard ${Date.now()}`);
    const strap = CATALOG['lower-third'].find((v) => v.name === 'Hairline')!.create({});
    m.addGraphicToShow(show.id, strap, {});
    const now = () => m.loadShows().find((s) => s.id === show.id)!;
    // Three cues of ONE graphic: a dashboard points at the cue, not at the graphic.
    const set = m.setShowCues(show.id, ['Anna', 'Ben', 'Cara'].map((label) => ({ sourceId: now().graphics[0].id, label, values: { f0: `${label} on air` } })));
    if (set.error) throw new Error(set.error);
    const failure = await commitDurableWrites();
    if (failure) throw new Error(failure);
    const { team, error } = await createTeam(`E2E team dashboard ${new Date().toISOString().slice(11, 19)}`, 'Owner');
    if (!team) throw new Error(`team: ${error}`);
    const moved = await moveProductionToTeam(now(), team.id);
    if (moved.error) throw new Error(`move: ${moved.error}`);
    return { id: show.id, code: team.joinCode, team: team.id };
  });
  await owner.goto(`/app#/production/${made.id}`);
  await expect(owner.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
  await publishProduction(owner);
  await shutStatusPanel(owner);

  // Arranged by hand, with no agent.
  await owner.getByTestId('production-setup').click();
  await owner.getByTestId('setup-dashboard').click();
  // An empty dashboard opens ready to be filled, and stays so while things are added.
  await owner.getByTestId('tile-add').first().click();
  for (const label of ['Anna', 'Ben']) await owner.getByTestId('tile-option').filter({ hasText: label }).click({ timeout: 10_000 });
  await owner.keyboard.press('Escape');
  await owner.getByTestId('dashboard-arrange').click();
  await expect(owner.getByTestId('dashboard-key')).toHaveCount(2);

  const mateContext = await browser.newContext();
  const airContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  try {
    const slug = await owner.evaluate(async (id) => (await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === id)?.outputSlug ?? '', made.id);
    expect(slug).toBeTruthy();
    const air = await airContext.newPage();
    await air.goto(`/output?production=${encodeURIComponent(slug)}`);
    const onAir = (text: string) => expect.poll(async () => (await Promise.all(air.frames().map((f) => f.locator('#f0').innerText({ timeout: 500 }).catch(() => '')))).join('|'), { timeout: 30_000 }).toContain(text);

    await installDoor(mateContext);
    const mate = await mateContext.newPage();
    await signInAs(mate, E2E_TEAMMATE_EMAIL, E2E_TEAMMATE_PASSWORD);
    await dismissWizard(mate).catch(() => undefined);
    const refused = await mate.evaluate(async (code) => {
      const { error } = await (await __noacgImport('/src/backend/teams.ts')).joinTeamByCode(code, 'Mate');
      await (await __noacgImport('/src/backend/teamProductions.ts')).refreshTeams();
      return error;
    }, made.code);
    expect(refused).toBeFalsy();
    await openProduction(mate, made.id);

    // The dashboard came with the production; how the page is looked at did not.
    await expect(mate.getByTestId('look-rundown')).toHaveAttribute('aria-pressed', 'true');
    await expect(mate.getByTestId('dashboard')).toHaveCount(0);
    await mate.getByTestId('look-dashboard').click();
    await expect(mate.getByTestId('dashboard-key')).toHaveCount(2);
    await mate.getByTestId('dashboard-fold').click();

    // The teammate's key puts the cue on the real output, and the owner's page says so.
    await press(mate, 'Anna');
    await onAir('Anna on air');
    await live(mate, 'Anna');
    await live(owner, 'Anna');
    await expect(key(owner, 'Anna')).toContainText('ON AIR');
    // Another cue of the same graphic replaces it, on both pages.
    await press(owner, 'Ben');
    await onAir('Ben on air');
    await live(mate, 'Ben');
    await live(mate, 'Anna', false);
    await shot(mate, 'dashboard-published-mate');

    // The teammate arranges it further while a cue is on air; the owner's page follows, Ben stays up.
    await mate.getByTestId('dashboard-arrange').click();
    await mate.getByTestId('tile-add').first().click();
    await mate.getByTestId('tile-option').filter({ hasText: 'Cara' }).click();
    await mate.keyboard.press('Escape');
    await mate.getByTestId('dashboard-arrange').click();
    await expect(owner.getByTestId('dashboard-key')).toHaveCount(3, { timeout: 30_000 });
    await live(owner, 'Ben');
    await expect(owner.getByTestId('dashboard-fold')).toHaveAttribute('aria-pressed', 'true'); // the teammate folded only their own rundown away

    await press(owner, 'Ben');
    await live(mate, 'Ben', false);
    await live(owner, 'Ben', false);
    await shot(owner, 'dashboard-published-owner');
  } finally {
    await mateContext.close().catch(() => undefined);
    await airContext.close().catch(() => undefined);
    await owner.evaluate(async (team) => (await __noacgImport('/src/backend/teams.ts')).deleteTeam(team), made.team).catch(() => undefined);
  }
});
