// covers: src/components/home/{ProductionSetupMenu.tsx,useAudienceInbox.ts}
// covers: src/components/home/ProductionPage.tsx
// covers: src/components/home/{ProductionDataPanel,ProductionDataWorkspace,SourcesLine,FillMore}.tsx, src/control/fillMore.ts
// covers: src/control/playoutSession.ts, src/control/productionDataSession.ts, src/components/home/useStorePart.ts
// covers: src/components/home/ProductionShell.tsx
// covers: src/control/airState.ts, src/control/sessionWire.ts
// covers: src/control/graphicVerbs.ts, src/control/verbDispatch.ts, src/control/verbView.ts
// covers: src/control/cueDraft.ts
// covers: src/components/home/ProductionHostWorkspace.tsx, src/control/hostGraphics.ts, src/audience/hostSetup.ts
//
// THE PRODUCTION HEADER, DECLUTTERED (docs/PLAYOUT_DASHBOARD.md §2, owner 2026-10-03: "the
// playout page is getting crowded"). What is pressed live stays in the header; the doors opened
// before a show are one Setup menu left of ■ All out, which always lists Data and Messages
// (data-sources C0: the door never moves); and the two views are in the switcher only while the
// production uses them, so a plain production shows Playout alone. A view the operator is
// standing on never leaves the switcher, and Messages (the Audience view, renamed; its route is
// still `audience`) counts what waits in its inbox. Offline, so Share is absent
// (e2e/auth.spec.ts pins that) and the inbox is the local one.

import { test, expect } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent } from './_create';
import { simulateArrivals } from './_interaction';
import { openDataPanel, expectPlayoutStillOpen, openWorkspace } from './_workspace';
import { settleDurableWrites } from './_durable';

test('a plain production shows Playout alone, and Setup holds every other door one press away', async ({ page }) => {
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  await openProductionWithCurrent(page, 'Plain Show');

  // No switcher at all: Playout is the only view this production uses.
  await expect(page.getByTestId('production-setup')).toBeVisible();
  await expect(page.locator('.pd-tabs')).toHaveCount(0);
  await expect(page.getByTestId('tab-playout')).toHaveCount(0);
  // Export and the Panel door are no longer header buttons of their own.
  await expect(page.getByTestId('export-production')).toHaveCount(0);
  await expect(page.getByTestId('panel-open')).toHaveCount(0);

  // Setup, in its order: practice, the panel, the production look, the dashboard, this browser's view settings, Export, the three views and the tour, always.
  // Playout settings join only while a playout system is on (#2302).
  const setup = page.getByTestId('production-setup');
  await setup.click();
  const menu = page.getByTestId('production-setup-menu');
  await expect(setup).toHaveAttribute('aria-expanded', 'true');
  await expect(menu.getByRole('menuitem')).toHaveText([
    /Practice/,
    /Stream Deck panel…\s*Off/,
    /Look…/,
    'Add a dashboard',
    'View settings…',
    'Keyboard shortcuts…',
    /Export…/,
    'Data…',
    'Interaction…',
    'Host…',
    'Show me around',
  ]);

  // Each door works from there, and choosing one closes the menu.
  await page.getByTestId('export-production').click();
  await expect(page.getByTestId('production-export-dialog')).toBeVisible();
  await page.getByTestId('production-export-dialog').locator('.gallery-close').click();
  await expect(page.getByTestId('production-export-dialog')).toBeHidden();

  // Escape closes it without choosing anything, and the keys are the operator's again.
  await setup.click();
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
});

test('Data… opens Data in its own tab, and once the production has a table Data joins the switcher', async ({ page }) => {
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  await openProductionWithCurrent(page, 'Data Show');

  await page.getByTestId('production-setup').click();
  const [data] = await Promise.all([page.context().waitForEvent('page'), page.getByTestId('setup-data').click()]);
  await expect(data.getByTestId('production-data')).toBeVisible();
  // The view you stand on is listed even before the production uses it: it never vanishes under you.
  await expect(data.getByTestId('tab-data')).toHaveAttribute('aria-current', 'page');
  await expect(data.getByTestId('tab-playout')).toBeVisible();
  await expect(data.getByTestId('tab-audience')).toHaveCount(0);
  await expectPlayoutStillOpen(page);
  await expect(page.getByTestId('tab-data')).toHaveCount(0);

  // A table makes it a production that uses Data: the Playout tab's switcher shows it now, and
  // Setup still lists both views, so neither door moves.
  await data.getByTestId('add-dataset').click();
  await settleDurableWrites(data);
  await expect(page.getByTestId('tab-data')).toBeVisible();
  await expect(page.getByTestId('tab-playout')).toHaveClass(/\bon\b/);
  await page.getByTestId('production-setup').click();
  await expect(page.getByTestId('setup-data')).toHaveText('Data…');
  await expect(page.getByTestId('setup-audience')).toHaveText('Interaction…');
});

test('Host… opens the Host tab; once opened Host joins the switcher, a ticked graphic stays ticked, and a note past 200 characters is refused (host-page AC-1, AC-2, AC-5)', async ({ page }) => {
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  await openProductionWithCurrent(page, 'Host Show');
  // AC-1: a production nobody opened the Host tab on lists no Host tab.
  await expect(page.getByTestId('tab-host')).toHaveCount(0);

  await page.getByTestId('production-setup').click();
  const [host] = await Promise.all([page.context().waitForEvent('page'), page.getByTestId('setup-host').click()]);
  await expect(host.getByTestId('production-host')).toBeVisible();
  await expect(host.getByTestId('tab-host')).toHaveAttribute('aria-current', 'page');
  await expectPlayoutStillOpen(page);
  // Offline there is no host page to reach: it says so, and nothing can be sent.
  await expect(host.getByTestId('host-local')).toBeVisible();
  await expect(host.getByTestId('host-preview')).toHaveCount(0);
  // A lower third is no message graphic and no quiz board, so it starts unticked; ticked, it stays
  // so through a reload (AC-2).
  const strap = host.getByTestId('host-graphics').getByRole('checkbox', { name: 'Hairline' });
  await expect(strap).not.toBeChecked();
  await strap.check();
  await settleDurableWrites(host);
  await host.reload();
  await expect(strap).toBeChecked();

  // The note: up to 200 characters counts, one more is refused, and Send stays off for it.
  const input = host.getByTestId('host-note-input');
  await input.fill('Wrap up');
  await expect(host.getByTestId('host-note-send')).toBeDisabled();
  await input.fill('x'.repeat(200));
  await expect(host.getByTestId('host-note-count')).toHaveText('200 / 200');
  await input.fill('x'.repeat(201));
  await expect(host.getByTestId('host-note-count')).toHaveText('200 characters at most');
  await expect(host.getByTestId('host-note-send')).toBeDisabled();

  // Opening it set the production up for a host page: Playout's switcher lists Host now.
  await settleDurableWrites(host);
  await expect(page.getByTestId('tab-host')).toBeVisible();
});

test('a production with an audience graphic lists Interaction, which counts the messages waiting', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'House Q&A' });
  await openProductionWithCurrent(page, 'Phone In');

  // An audience card in the pool: Interaction is in the switcher from the start, Data is not.
  await expect(page.getByTestId('tab-audience')).toHaveText('Interaction');
  await expect(page.getByTestId('tab-data')).toHaveCount(0);
  await expect(page.getByTestId('tab-audience-count')).toHaveCount(0);

  const [audience] = await Promise.all([page.context().waitForEvent('page'), page.getByTestId('tab-audience').click()]);
  await expect(audience.getByTestId('production-audience')).toBeVisible();
  await expect(audience.getByTestId('tab-audience-count')).toHaveCount(0);

  // Three arrive: "Interaction 3". Approving one leaves two waiting.
  await simulateArrivals(audience);
  await expect(audience.getByTestId('tab-audience')).toHaveText('Interaction3');
  await expect(audience.getByTestId('tab-audience-count')).toHaveText('3');
  await audience.locator('.pd-aud-row').first().getByTestId('audience-more').click();
  await audience.getByTestId('audience-approve').click();
  await expect(audience.getByTestId('tab-audience-count')).toHaveText('2');
});

// THE DATA OVERVIEW (data-sources C1c, AC-9; sheet-data-flow AC-9): Data opens on what the
// production uses, in the one vocabulary - every source with who reads it, how often, last checked
// and last changed, and Pause; every value under where it comes from with the graphics showing
// it. Paths, the seed, Raw JSON and the per-field table sit behind Advanced, and still work.
test('Data opens on an overview of sources and values in the one vocabulary, and Advanced holds the rest', async ({ page }) => {
  test.setTimeout(120_000);
  await page.context().route(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/[^/]+\/export/, (route) =>
    route.fulfill({ status: 200, contentType: 'text/csv', headers: { 'access-control-allow-origin': '*' }, body: 'Name,Value\nName,Ann Lee\nTitle,"Chief\nEditor"\n' }),
  );
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  await openProductionWithCurrent(page, 'Overview Night');
  await page.getByTestId('cue-connect').click();
  const review = page.getByTestId('cue-connect-menu');
  await review.getByTestId('cue-connect-link').fill('https://docs.google.com/spreadsheets/d/1NoaCGStubSheet0000000000/edit#gid=0');
  await review.getByTestId('cue-connect-read').click();
  await review.getByTestId('cue-connect-label').fill('Guests');
  await review.getByTestId('cue-connect-confirm').click();
  await expect(await openDataPanel(page)).toContainText('checked');

  const data = await openWorkspace(page, 'data');
  const overview = data.getByTestId('data-overview');
  // The source: what it is, whether it works, checked versus changed, and how much of it fills what.
  const source = overview.getByTestId(/^data-source-s[0-9a-f]+$/);
  await expect(source.locator('h3')).toHaveText('Guests');
  await expect(source.getByTestId('data-source-state')).toHaveText('✓ Works');
  await expect(source.getByTestId('data-source-status')).toHaveAttribute('title', 'Read by another tab of this production, about every 5 s');
  await expect(source.getByTestId('data-source-open')).toHaveAttribute('href', 'https://docs.google.com/spreadsheets/d/1NoaCGStubSheet0000000000/edit#gid=0');
  await expect(source.getByTestId('data-source-status')).toHaveText(/^checked \d+ s ago · changed \d+ s ago$/);
  await expect(source.getByTestId('data-source-users')).toHaveText('fills Hairline (2 of 2 values)');
  // Its value, by the name the Sheet gives it, and the graphic showing it.
  const name = overview.getByTestId(/^data-item-sheet\..*\.values\.Name$/);
  await expect(name).toContainText('Name');
  await expect(name.getByTestId('data-item-value')).toHaveValue('Ann Lee');
  await expect(name.getByTestId('data-item-users')).toHaveText('Shown by Hairline');
  // A cell with a line break is read here, never typed into a one-line box that would flatten it.
  const lines = overview.getByTestId(/^data-item-sheet\..*\.values\.Title$/);
  await expect(lines.getByTestId('data-item-value')).toHaveText('2 lines: Chief … · edit it in the Sheet');

  // What this production does not use is folded under it, and opens there.
  await expect(data.getByTestId('data-api-card')).toBeHidden();
  await data.locator('.pd-fold summary').filter({ hasText: 'Tables' }).click();
  await expect(data.getByTestId('add-dataset')).toBeVisible();

  // The default surface speaks the one vocabulary.
  const words = await data.getByTestId('production-data').evaluate((el) => (el as HTMLElement).innerText);
  expect(words).not.toMatch(/\bpaths?\b|\bseed\b|raw json|\bbindings?\b/i);

  // Advanced holds the tree by its paths, and it still works: a value added there is local
  // content on the overview, with no freshness to report because nothing reads it.
  await data.getByTestId('data-advanced-toggle').click();
  await expect(data.getByTestId('data-raw-toggle')).toBeVisible();
  await expect(data.getByTestId('production-bindings')).toBeVisible();
  await data.getByTestId('data-new-path').fill('show.title');
  await data.getByTestId('data-new-value').fill('Helsinki');
  await data.getByTestId('data-add').click();
  const local = data.getByTestId('data-local');
  const title = local.getByTestId('data-item-show.title');
  await expect(title.getByTestId('data-item-value')).toHaveValue('Helsinki');
  await expect(title.getByTestId('data-item-users')).toHaveText('Not shown by any graphic');
  await expect(local).not.toContainText('checked');
  // A value typed on the overview is the same value Advanced shows.
  await title.getByTestId('data-item-value').fill('Tampere');
  await title.getByTestId('data-item-value').press('Enter');
  await expect(data.getByTestId('data-value-show.title')).toHaveValue('Tampere');

  // Pause from the overview reaches the Playout line; Resume reads again.
  await source.getByTestId('data-source-pause').click();
  await expect(source.getByTestId('data-source-state')).toHaveText('Paused');
  await expect(await openDataPanel(page)).toContainText('Sheet: Guests · paused');
  await source.getByTestId('data-source-pause').click();
  await expect(await openDataPanel(page)).toContainText('checked', { timeout: 10_000 });
});

// ONE SHEET, SEVERAL GRAPHICS: the sheet one graphic follows is offered to every other whose field
// titles it names. One on air starts unticked, because connecting it changes it there at once.
test('Fill more graphics connects the ones a sheet names, and one on air only when it is ticked', async ({ page }) => {
  test.setTimeout(60_000);
  await page.context().route(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/[^/]+\/export/, (route) =>
    route.fulfill({ status: 200, contentType: 'text/csv', headers: { 'access-control-allow-origin': '*' }, body: 'Name,Value\nName,Ann Lee\nTitle,Editor\nPlayer 1: name,Bo\nPlayer 1: club,"Home\nAway"\nPlayer 2: name,Cy\nPlayer 2: club,HIFK\nPlayer 3: name,Di\nPlayer 3: club,TPS\n' }),
  );
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const id = await openProductionWithCurrent(page, 'Fill Night');
  // The same design twice more: one stays off air, one is taken.
  await page.evaluate(async (showId) => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const show = shows.loadShows().find((s) => s.id === showId)!;
    const { template } = show.graphics[0];
    for (const name of ['Guest', 'Expert']) shows.addGraphicToShow(showId, { ...template, name });
    await commitDurableWrites();
  }, id);
  await page.reload();
  const cue = (name: string) => page.getByTestId('cue-list').locator('.pd-cue').filter({ hasText: name }).first().locator('.pd-cue-label');
  await cue('Hairline').click();
  await page.getByTestId('cue-connect').click();
  const review = page.getByTestId('cue-connect-menu');
  await review.getByTestId('cue-connect-link').fill('https://docs.google.com/spreadsheets/d/1NoaCGStubSheet0000000000/edit#gid=0');
  await review.getByTestId('cue-connect-read').click();
  await review.getByTestId('cue-connect-confirm').click();
  await expect(await openDataPanel(page)).toContainText('checked');
  await page.keyboard.press('Escape');
  await cue('Expert').click();
  await page.getByTestId('verb-take').click();
  const air = page.frameLocator('[data-testid="program-stage"] iframe[title="Expert"]').locator('body');
  await expect(air).toBeVisible();
  await expect(air).not.toContainText('Ann Lee');

  const data = await openWorkspace(page, 'data');
  await data.getByTestId('data-fill-more').click();
  const list = data.getByTestId('data-fill-list');
  const guest = list.locator('label').filter({ hasText: 'Guest' });
  const expert = list.locator('label').filter({ hasText: 'Expert' });
  await expect(guest).toContainText('2 of 2 fields');
  await expect(guest.getByRole('checkbox')).toBeChecked();
  await expect(expert).toContainText('On air');
  await expect(expert.getByRole('checkbox')).not.toBeChecked();
  await list.getByTestId('data-fill').click();
  await expect(data.getByTestId('data-fill-note')).toHaveText('Now fills Guest too.');
  await expect(data.getByTestId('data-source-users')).toHaveText('fills Hairline (2 of 2 values) and Guest (2 of 2 values)');
  await settleDurableWrites(data);
  await cue('Guest').click();
  await expect(page.getByTestId('cue-bound-f0')).toBeVisible();
  await expect(air).not.toContainText('Ann Lee');

  // Ticked by hand, the one on air follows as well. It was the last, and the note stays all the same.
  await data.getByTestId('data-fill-more').click();
  await expert.getByRole('checkbox').check();
  await list.getByTestId('data-fill').click();
  await expect(data.getByTestId('data-fill-note')).toHaveText('Now fills Expert too.');
  await expect(data.getByTestId('data-fill-more')).toHaveCount(0);
  await expect(air).toContainText('Ann Lee');

  // Next week's copy of the workbook takes the place of this one for every graphic at once. A tab
  // without the values, and one that lacks some, change nothing.
  const another = data.getByTestId('data-another');
  const users = 'fills Hairline (2 of 2 values), Guest (2 of 2 values), Expert (2 of 2 values) and Late (2 of 2 values)';
  const tab = (gid: string, body: string) =>
    page.context().route(new RegExp(`/1NoaCGStubSheet1111111111/export.format=csv${gid && `&gid=${gid}`}$`), (route) => route.fulfill({ status: 200, contentType: 'text/csv', headers: { 'access-control-allow-origin': '*' }, body }));
  await tab('1', 'Start here\nMake a copy of this sheet\n');
  await tab('2', 'Name,Value\nName,Bo Ek\n');
  await tab('3', 'Name,Value\nName,Bo Ek\nTitle,Host\nPlayer 1: name,Bo\nPlayer 1: club,"Home\nAway"\nPlayer 2: name,Cy\nPlayer 2: club,HIFK\nPlayer 3: name,Di\nPlayer 3: club,TPS\n');
  await data.getByTestId('data-another-sheet').click();
  const link = (gid: string) => another.getByTestId('data-another-link').fill(`https://docs.google.com/spreadsheets/d/1NoaCGStubSheet1111111111/edit#gid=${gid}`);
  const use = another.getByTestId('data-another-use');
  await link('1');
  await use.click();
  await expect(another.getByTestId('data-another-note')).toContainText('This tab has none of the values');
  await link('2');
  await use.click();
  await expect(another.getByTestId('data-another-note')).toContainText('no usable value for Title');
  await expect(air).toContainText('Ann Lee');
  // Paused, the sheet keeps its place: the new one would start reading.
  await data.getByTestId('data-source-pause').click();
  await expect(another).toHaveCount(0);
  await data.getByTestId('data-source-pause').click();
  await data.getByTestId('data-another-sheet').click();
  // A link that names no tab reads the first one, and says so before it is used.
  await tab('', 'Name,Value\nName,\nTitle,\n');
  await another.getByTestId('data-another-link').fill('https://docs.google.com/spreadsheets/d/1NoaCGStubSheet1111111111/edit?usp=sharing');
  await use.click();
  await expect(another.getByTestId('data-another-air')).toHaveText('The link names no tab, so this is the Sheet’s first one. Every value in it is empty. On air and changes at once: Expert.');
  await link('3');
  await use.click();
  await expect(another.getByTestId('data-another-air')).toHaveText('On air and changes at once: Expert.');
  // Another graphic starts to follow the sheet meanwhile: what was checked no longer holds.
  await page.evaluate(async (showId) => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const show = shows.loadShows().find((s) => s.id === showId)!;
    shows.addGraphicToShow(showId, { ...show.graphics[0].template, name: 'Late' });
    await commitDurableWrites();
  }, id);
  await data.getByTestId('data-fill-more').click();
  await list.getByTestId('data-fill').click();
  await expect(data.getByTestId('data-fill-note')).toHaveText('Now fills Late too.');
  await expect(another.getByTestId('data-another-air')).toHaveCount(0);
  await use.click();
  await expect(another.getByTestId('data-another-air')).toBeVisible();
  await expect(air).toContainText('Ann Lee');
  await use.click();
  await expect(another).toHaveCount(0);
  await expect(air).toContainText('Bo Ek', { timeout: 10_000 });
  await expect(air).not.toContainText('Ann Lee');
  await expect(data.getByTestId('data-source-users')).toHaveText(users);
  await settleDurableWrites(data);

  // A graphic whose titles name rows and columns shows its values as that table. A value of two lines
  // is only read there: a one-line box would join them, and send that on air at the next edit.
  await page.evaluate(async (showId) => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const show = shows.loadShows().find((s) => s.id === showId)!;
    const { template } = show.graphics[0];
    const titles = [1, 2, 3].flatMap((n) => [`Player ${n}: name`, `Player ${n}: club`]);
    shows.addGraphicToShow(showId, { ...template, name: 'Board', fields: titles.map((title, n) => ({ field: `f${n}`, ftype: 'textfield' as const, title, value: '' })) });
    await commitDurableWrites();
  }, id);
  await data.getByTestId('data-fill-more').click();
  await expect(list.locator('label').filter({ hasText: 'Board' })).toContainText('6 of 6 fields');
  await list.getByTestId('data-fill').click();
  await expect(data.getByTestId('data-fill-note')).toHaveText('Now fills Board too.');
  const table = data.getByTestId('data-source-values').locator('table');
  await expect(table.getByLabel('Player 2: club')).toHaveValue('HIFK');
  await expect(table.locator('tr').filter({ hasText: 'Player 1' }).locator('span[data-testid="data-item-value"]')).toHaveText('2 lines: Home … · edit it in the Sheet');
});
