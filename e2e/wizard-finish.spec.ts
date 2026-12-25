// covers: src/components/wizard/**, !src/components/wizard/import/**
// focus

import { test, expect, type Page } from '@playwright/test';
import { addToProductionFromFinish, finishIntoNewEditor } from './_create';
import { pickDesign } from './_browse';
import { awaitDurableReady, settleDurableWrites } from './_durable';

// The wizard's FINISH step and the standalone export window.
//
// What is pinned here is the branch: everything before Finish configures the graphic, and
// Finish asks where it goes. THE PRIMARY DOOR is a production (docs/GOALS_ARCHIVE.md "Student
// release" step 6) — the road to air; Export ships just the files; the editor door is
// current artwork-editing continuation. The retired code-editor door stays absent.

/** Walk Entry → Browse → pick a design, then Next through to the Finish step. */
async function toFinishStep(page: Page, variantName = 'Hairline') {
  await page.goto('/app');
  await expect(page.getByTestId('creation-wizard')).toBeVisible();
  await page.locator('[data-entry="template"]').click();
  await pickDesign(page, variantName);
  // Fields → Style → Animation → Finish. The rail is 1:1 with the step index, so walking it
  // with Next is what a user does and what proves the new step is reachable.
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Next →' }).click();
  await expect(page.getByTestId('wz-finish-name')).toBeVisible();
}

test('finish: the production door leads, export follows, and the retired code door is absent', async ({ page }) => {
  await toFinishStep(page);

  await expect(page.locator('.wz-dot').last()).toHaveText(/Finish/);
  await expect(page.getByTestId('wz-finish-production-go')).toBeVisible();
  await expect(page.getByTestId('wz-finish-export')).toBeVisible();
  // No code-editor door (no-old-editor.spec.ts pins that nothing brings it back).
  await expect(page.getByTestId('wz-finish-editor')).toHaveCount(0);
  // The footer shortcuts stand down here — the door cards ARE the actions.
  await expect(page.getByTestId('wz-skip-to-finish')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Next →' })).toHaveCount(0);

  // With nothing saved yet the picker offers exactly "new production".
  await expect(page.getByTestId('wz-finish-production')).toHaveValue('new');

  // The read-back names what was actually chosen, so the branch is taken in full view.
  await expect(page.locator('.wz-finish-summary')).toContainText('Hairline');
  await expect(page.locator('.wz-finish-summary')).toContainText('1920×1080');
});

test('finish: productions are listed newest first and the newest is preselected (#3460)', async ({ page }) => {
  // Stored order is oldest first; the reader who just made a production means that one.
  await page.goto('/app');
  await awaitDurableReady(page);
  await page.evaluate(async () => {
    const { createShowNamed } = await __noacgImport('/src/model/shows.ts');
    createShowNamed('Older Show');
    await new Promise((r) => setTimeout(r, 5));
    createShowNamed('Newer Show');
    await new Promise((r) => setTimeout(r));
  });
  await settleDurableWrites(page);
  await toFinishStep(page);
  const pick = page.getByTestId('wz-finish-production');
  await expect(pick.locator('option')).toHaveText([/^Newer Show/, /^Older Show/, /New production/]);
  await expect(pick.locator('option:checked')).toContainText('Newer Show');
});

/** Make a production in a SECOND tab of the same browser, as a reader coming back to the wizard
 *  would have, and wait for its write to land so the first tab adopts it. */
async function makeShowInAnotherTab(page: Page, name: string): Promise<void> {
  const other = await page.context().newPage();
  await other.goto('/app');
  await awaitDurableReady(other);
  await other.evaluate(async (n) => {
    const { createShowNamed } = await __noacgImport('/src/model/shows.ts');
    createShowNamed(n);
    await new Promise((r) => setTimeout(r));
  }, name);
  await settleDurableWrites(other);
  await other.close();
}

test('finish: a production made in another tab while Finish is open is listed and preselected (#3488)', async ({ page }) => {
  await page.goto('/app');
  await awaitDurableReady(page);
  await page.evaluate(async () => {
    const { createShowNamed } = await __noacgImport('/src/model/shows.ts');
    createShowNamed('Older Show');
    await new Promise((r) => setTimeout(r));
  });
  await settleDurableWrites(page);
  await toFinishStep(page);
  const pick = page.getByTestId('wz-finish-production');
  await expect(pick.locator('option:checked')).toContainText('Older Show');

  await makeShowInAnotherTab(page, 'Made Elsewhere');
  await expect(pick.locator('option')).toHaveText([/^Made Elsewhere/, /^Older Show/, /New production/]);
  await expect(pick.locator('option:checked')).toContainText('Made Elsewhere');
});

test('finish: a reader\'s own production pick survives another tab making one (#3488)', async ({ page }) => {
  await page.goto('/app');
  await awaitDurableReady(page);
  await page.evaluate(async () => {
    const { createShowNamed } = await __noacgImport('/src/model/shows.ts');
    createShowNamed('Older Show');
    await new Promise((r) => setTimeout(r, 5));
    createShowNamed('Newer Show');
    await new Promise((r) => setTimeout(r));
  });
  await settleDurableWrites(page);
  await toFinishStep(page);
  const pick = page.getByTestId('wz-finish-production');
  await pick.selectOption({ label: 'Older Show (0 graphics)' });

  await makeShowInAnotherTab(page, 'Made Elsewhere');
  await expect(pick.locator('option').first()).toHaveText(/^Made Elsewhere/);
  await expect(pick.locator('option:checked')).toContainText('Older Show');
});

test('finish: the production door saves, pools with a seeded cue, and lands on the production page', async ({ page }) => {
  await toFinishStep(page);
  await page.getByTestId('wz-finish-name').fill('Guest Strap');
  await page.getByTestId('wz-finish-production-name').fill('Friday Show');
  await addToProductionFromFinish(page);

  // The wizard closes onto the PRODUCTION page — the road to air.
  await expect(page.getByTestId('creation-wizard')).toBeHidden();
  await expect(page).toHaveURL(/#\/production\//);
  await expect(page.getByTestId('production-page')).toBeVisible();

  const state = await page.evaluate(async () => {
    const { loadGraphics } = await __noacgImport('/src/model/library.ts');
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const graphics = loadGraphics();
    const show = loadShows().find((s) => s.name === 'Friday Show');
    return {
      libraryNames: graphics.map((g) => g.name),
      pool: show?.graphics.map((g) => ({ name: g.name, linked: g.graphicId === graphics[0]?.id })) ?? [],
      cues: show?.cues?.map((c) => c.label) ?? [],
      hasLook: Boolean(show?.look?.palette?.accent),
    };
  });
  // Library record FIRST (never lose the work), pool copy with the back-link, one cue
  // auto-seeded from the field defaults, and the look captured onto the new production.
  expect(state.libraryNames).toEqual(['Guest Strap']);
  expect(state.pool).toEqual([{ name: 'Guest Strap', linked: true }]);
  expect(state.cues).toEqual(['Guest Strap']);
  expect(state.hasLook).toBe(true);
});

test('a graphic added to a rundown is selected, from the wizard and from the library list', async ({ page }) => {
  await page.goto('/app');
  await awaitDurableReady(page);
  await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const { createShowNamedChecked, addGraphicToShow } = await __noacgImport('/src/model/shows.ts');
    const { show } = createShowNamedChecked('Friday Show');
    addGraphicToShow(show.id, { ...variantById('lt01')!.create({}), name: 'Opening' });
    createGraphic(variantById('lt01')!.create({}), { name: 'From library' });
  });
  await settleDurableWrites(page);
  const selected = page.getByTestId('cue-list').locator('.pd-cue.selected');

  await page.goto('/app#/new');
  await page.locator('[data-entry="template"]').click();
  await pickDesign(page, 'Hairline');
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Next →' }).click();
  // Friday Show, the only production, is already picked.
  await page.getByTestId('wz-finish-name').fill('Guest Strap');
  await addToProductionFromFinish(page);
  await expect(page.getByTestId('cue-list').locator('.pd-cue')).toHaveCount(2, { timeout: 20_000 });
  await expect(selected).toHaveCount(1);
  await expect(selected).toContainText('Guest Strap');

  await page.getByTestId('add-graphic-pick').selectOption({ label: 'From library' });
  await page.getByTestId('add-graphic').click();
  await expect(selected).toContainText('From library');

  // Adding again updates the graphic and brings no cue, so the selection stays where it is.
  await page.getByTestId('cue-list').locator('.pd-cue', { hasText: 'Opening' }).click();
  await expect(selected).toContainText('Opening');
  await page.getByTestId('add-graphic-pick').selectOption({ label: 'From library' });
  await page.getByTestId('add-graphic').click();
  await expect(page.getByTestId('add-graphic-pick')).toHaveValue('');
  await expect(selected).toContainText('Opening');
});

// ── LEAVING THE WIZARD ON PURPOSE ────────────────────────────────────────────────────────
// Two halves of one bad minute the owner walked into on 2026-09-02; the half still to build is
// scoped in https://github.com/NoaCG/NoaCG-Studio/blob/745c6f2dcd9ce5e82cc6655c652e08f0568800fd/docs/backlog/back-to-the-wizard.md.
// The production door used to hand a graphic to a rundown chosen in a
// dropdown and leave the wizard behind, silently, while the door beside it opened a window and
// asked something — so the quiet one was pressed by mistake, and there was no way back.

test('finish: the production door names the rundown before it leaves the wizard', async ({ page }) => {
  await toFinishStep(page);
  await page.getByTestId('wz-finish-name').fill('Guest Strap');
  await page.getByTestId('wz-finish-production-name').fill('Friday Show');
  await page.getByTestId('wz-finish-production-go').click();

  // The whole value is PRINTING the destination the dropdown let the reader walk past — a bare
  // "are you sure" would have stopped the wrong press without ever saying what was wrong.
  const ask = page.getByTestId('wz-finish-production-confirm');
  await expect(ask).toBeVisible();
  await expect(ask.getByTestId('wz-finish-production-confirm-dest')).toContainText('Friday Show');
  await expect(ask).toContainText('Guest Strap');

  // Cancel is a real answer: nothing is saved, nothing is created, and the step is still there
  // with the picker to change.
  await ask.getByTestId('wz-finish-production-confirm-cancel').click();
  await expect(ask).toBeHidden();
  await expect(page.getByTestId('wz-finish-name')).toBeVisible();
  expect(
    await page.evaluate(async () => {
      const { loadGraphics } = await __noacgImport('/src/model/library.ts');
      const { loadShows } = await __noacgImport('/src/model/shows.ts');
      return loadGraphics().length + loadShows().length;
    }),
  ).toBe(0);

  // And the door still works when the answer is yes.
  await addToProductionFromFinish(page);
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });
});

test('back after creating returns to the wizard, warns, and replaces rather than duplicates', async ({ page }) => {
  await page.goto('/app');
  // AN OLDER PRODUCTION EXISTS. The picker falls back to the FIRST saved production when
  // nothing points it anywhere, so a walk-back that forgot where it had been would default to
  // this one and append a second copy of the graphic to a show the reader never named.
  await page.evaluate(async () => {
    const { createShowNamed } = await __noacgImport('/src/model/shows.ts');
    createShowNamed('Old Show');
  });
  await settleDurableWrites(page); // it has to survive toFinishStep's own reload
  await toFinishStep(page);
  await page.getByTestId('wz-finish-name').fill('Guest Strap');
  await page.getByTestId('wz-finish-production-pick').locator('select').selectOption('new');
  await page.getByTestId('wz-finish-production-name').fill('Friday Show');
  await addToProductionFromFinish(page);
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });

  // The walk pushed a history entry per step, so Back off the production page is the way back
  // in — and it lands on the step the walk ENDED on, not the one the entry happens to name.
  await page.goBack();
  const warn = page.getByTestId('wz-resume-confirm');
  await expect(warn).toBeVisible();
  // It NAMES what re-entering costs: the graphic is rebuilt, and the rundown copy is replaced.
  await expect(warn).toContainText('Guest Strap');
  await expect(warn).toContainText('rebuilds the graphic');
  await expect(warn).toContainText('Friday Show');
  // THE PICKER AGREES WITH THE WARNING ON THE FIRST PRESS. Finish's step reads the walk's
  // production once, when it mounts, and the wizard sets that value in the effect that re-opens
  // it — so the two have to be in the right order, and this is the press that measures it. The
  // same assertion after the SECOND press cannot: by then the first press has already left the
  // value in place, and a step that adopted it a render too late would read as correct.
  await expect(page.getByTestId('wz-finish-production').locator('option:checked')).toContainText(
    'Friday Show',
  );

  // "Leave it as it is" puts the reader back where the door had landed them — not on Home.
  await warn.getByTestId('wz-resume-confirm-cancel').click();
  await expect(warn).toBeHidden();
  await expect(page.getByTestId('production-page')).toBeVisible();

  await page.goBack();
  await expect(warn).toBeVisible();
  await warn.getByTestId('wz-resume-confirm-go').click();
  await expect(warn).toBeHidden();
  // The whole walk came back, not just the last screen: the rail is complete and the answers
  // are the ones that made the graphic.
  await expect(page.getByTestId('wz-finish-name')).toBeVisible();
  await expect(page.locator('.wz-finish-summary')).toContainText('Hairline');
  // And it still points at the production it went into, not at the oldest one — the warning
  // promised that copy would be replaced, so the picker has to agree with it.
  await expect(page.getByTestId('wz-finish-production').locator('option:checked')).toContainText('Friday Show');

  // Change the one thing the reader came back for, then finish again.
  await page.locator('.wz-dot', { hasText: 'Animation' }).click();
  await page.locator('.wz-anim', { hasText: 'Fade' }).first().click();
  await page.locator('.wz-dot', { hasText: 'Finish' }).click();
  // And renames it. The production's copy is linked to this walk's record, so it is still the one
  // replaced, under the name the production gave it (#779): the dialog names that one.
  await page.getByTestId('wz-finish-name').fill('Guest Strap Two');
  await page.getByTestId('wz-finish-production-go').click();
  // The confirmation tells the truth about a second pass: this REPLACES, it does not add.
  const again = page.getByTestId('wz-finish-production-confirm');
  await expect(again).toContainText('Already holds a graphic called Guest Strap. This one takes its place.');
  await expect(again).toContainText('Guest Strap Two goes back into this production as Guest Strap');
  await again.getByTestId('wz-finish-production-confirm-go').click();
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });

  // ONE library record (renamed) and ONE pool entry under the name the production gave it, with
  // the seeded cue still pointing at it. A walk
  // back that minted a second "Guest Strap" every time would make re-entry worse than no
  // re-entry at all.
  const state = await page.evaluate(async () => {
    const { loadGraphics } = await __noacgImport('/src/model/library.ts');
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const graphics = loadGraphics();
    const shows = loadShows();
    const show = shows.find((s) => s.name === 'Friday Show')!;
    return {
      names: graphics.map((g) => g.name),
      pool: show.graphics.map((g) => ({ name: g.name, linked: g.graphicId === graphics[0]?.id })),
      cues: (show.cues ?? []).length,
      // The older production must be untouched: the second pass went where the first one did.
      otherPool: shows.find((s) => s.name === 'Old Show')?.graphics.length ?? -1,
    };
  });
  expect(state.names).toEqual(['Guest Strap Two']);
  expect(state.pool).toEqual([{ name: 'Guest Strap', linked: true }]);
  expect(state.cues).toBe(1);
  expect(state.otherPool).toBe(0);
});

test('finish: a graphic named like the production picture graphic is added beside it, and says so (#1323)', async ({ page }) => {
  await page.goto('/app');
  await awaitDurableReady(page);
  // Two productions holding a graphic called Pictures: one its OWN picture graphic (no library
  // link), the other an unlinked copy of an ordinary graphic. The write keeps the first and adds
  // beside it, and replaces the second (model/poolIdentity.ts `poolPlacement`).
  await page.evaluate(async () => {
    const { createShowNamed, addGraphicToShow } = await __noacgImport('/src/model/shows.ts');
    const { createPictureTemplate } = await __noacgImport('/src/templates/picture.ts');
    const own = createShowNamed('Picture Show');
    addGraphicToShow(own.id, { ...createPictureTemplate(), name: 'Pictures' });
    const copy = createShowNamed('Copy Show');
    addGraphicToShow(copy.id, { ...createPictureTemplate(), name: 'Pictures', type: 'blank' });
  });
  await settleDurableWrites(page);
  await toFinishStep(page);
  await page.getByTestId('wz-finish-name').fill('Pictures');
  const pick = page.getByTestId('wz-finish-production-pick').locator('select');
  const ask = page.getByTestId('wz-finish-production-confirm');

  // A real same-name replace still says it replaces.
  await pick.selectOption({ label: 'Copy Show (1 graphic)' });
  await page.getByTestId('wz-finish-production-go').click();
  await expect(ask).toContainText('Already holds a graphic called Pictures. This one takes its place.');
  await expect(ask).toContainText('The copy in the production is replaced.');
  await ask.getByTestId('wz-finish-production-confirm-cancel').click();

  // The production's own picture graphic is not replaced: it moves to a free name.
  await pick.selectOption({ label: 'Picture Show (1 graphic)' });
  await page.getByTestId('wz-finish-production-go').click();
  await expect(ask).toBeVisible();
  await expect(ask).not.toContainText('takes its place');
  await expect(ask).not.toContainText('replaced');
  await expect(ask).toContainText('A copy joins the production');
  await expect(ask).toContainText('Its picture graphic is renamed Pictures 2.');
  await ask.getByTestId('wz-finish-production-confirm-go').click();
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });

  // And the write did what the dialog said.
  const pool = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return loadShows().find((s) => s.name === 'Picture Show')!.graphics.map((g) => `${g.name}:${g.type}:${!!g.graphicId}`);
  });
  expect(pool.sort()).toEqual(['Pictures 2:picture:false', 'Pictures:lower-third:true'].sort());
});

test('finish: skip-to-finish jumps from Browse once a design is picked', async ({ page }) => {
  await page.goto('/app');
  await expect(page.getByTestId('creation-wizard')).toBeVisible();
  await page.locator('[data-entry="template"]').click();
  await pickDesign(page, 'Hairline');
  // One click instead of four Nexts: the remaining steps keep their defaults.
  await page.getByTestId('wz-skip-to-finish').click();
  await expect(page.getByTestId('wz-finish-name')).toBeVisible();
  // The rail's forward dots unlocked too — Back to Style directly is one click.
  await page.locator('.wz-dot', { hasText: 'Style' }).click();
  // The palette grid, not the typeface picker: what this asserts is "the rail landed on
  // Style", and the picker now sits behind the collapsed Typeface row (handoff §2d), so a
  // visibility check on it would be testing the disclosure rather than the jump.
  await expect(page.locator('.wz-palettes')).toBeVisible();
  await page.locator('.wz-dot', { hasText: 'Finish' }).click();
  await expect(page.getByTestId('wz-finish-name')).toBeVisible();
});

test('finish: the editor door creates the project and leaves saving to the user', async ({ page }) => {
  await toFinishStep(page);
  await page.getByTestId('wz-finish-name').fill('Studio Guest Strap');
  await finishIntoNewEditor(page);

  await expect(page.getByTestId('creation-wizard')).toBeHidden();
  // The name reaches the template itself, so the topbar and a later Save agree with it.
  await expect(page.locator('.ef-document-name')).toContainText('Studio Guest Strap');
  await expect(page.getByTestId('save-status')).toHaveText('Not saved');
  // Nothing was written to the library: this door hands over to the editor, where Save is
  // the user's move — exactly as it was before the step existed.
  const saved = await page.evaluate(async () => {
    const { loadGraphics } = await __noacgImport('/src/model/library.ts');
    return loadGraphics().length;
  });
  expect(saved).toBe(0);
});

test('finish: the export door saves the graphic and opens the export window over the wizard', async ({ page }) => {
  await toFinishStep(page);
  await page.getByTestId('wz-finish-name').fill('Match Day Strap');
  await page.getByTestId('wz-finish-export').click();

  // The editor is never revealed: the export window opens over the wizard.
  await expect(page.getByTestId('creation-wizard')).toBeVisible();
  const win = page.getByTestId('export-window');
  await expect(win).toBeVisible();
  await expect(win.locator('h2')).toContainText('Match Day Strap');

  // Every zip target is offered, and the gate is green for a catalog design.
  await expect(win.locator('input[name="export-target"]')).toHaveCount(6);
  await expect(win.locator('.status-ok')).toContainText('valid and ready to export');

  // The graphic survives the session — an export-only creation that vanished would cost the
  // user every wizard choice to get the same package back.
  const names = await page.evaluate(async () => {
    const { loadGraphics } = await __noacgImport('/src/model/library.ts');
    return loadGraphics().map((g) => g.name);
  });
  expect(names).toEqual(['Match Day Strap']);

  // Closing the window leaves the user in the library, holding what they just made.
  await win.locator('.gallery-close').click();
  await expect(win).toBeHidden();
  await expect(page.getByTestId('creation-wizard')).toBeVisible();
  await page.getByTestId('wz-home').click();
  await expect(page.getByTestId('creation-wizard')).toBeHidden();

  await page.locator('.home-nav button', { hasText: 'Graphics' }).click();
  await expect(page.locator('.lib-row')).toContainText('Match Day Strap');
});

/** Export a graphic under `name`, then rewind the wizard with ✕ and start a fresh catalog walk
 *  as far as its Finish step. The export door is what makes this reachable without leaving the
 *  wizard at all: it mints a record and stays open. */
async function exportThenRewind(page: Page, name: string): Promise<void> {
  await toFinishStep(page);
  await page.getByTestId('wz-finish-name').fill(name);
  await page.getByTestId('wz-finish-export').click();
  const win = page.getByTestId('export-window');
  await expect(win).toBeVisible();
  await win.locator('.gallery-close').click();
  await expect(win).toBeHidden();

  await page.locator('[data-testid="creation-wizard"] .gallery-close').click();
  await expect(page.locator('[data-entry="template"]')).toBeVisible();
  await page.locator('[data-entry="template"]').click();
  await pickDesign(page, 'Hairline');
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Next →' }).click();
}

async function libraryNames(page: Page): Promise<string[]> {
  return (await page.evaluate(async () => {
    const { loadGraphics } = await __noacgImport('/src/model/library.ts');
    return loadGraphics().map((g) => g.name);
  })) as string[];
}

test('finish: rewinding with ✕ makes the next graphic its own record', async ({ page }) => {
  // A SECOND PASS AND A SECOND GRAPHIC LOOK ALIKE AT THE SAVE, and only the walk tells them
  // apart. Coming back into one walk to change something writes over the record that walk made;
  // rewinding with ✕ ENDS the walk, so what the reader builds afterwards is its own graphic.
  await exportThenRewind(page, 'Match Day Strap');
  await page.getByTestId('wz-finish-name').fill('Friday Strap');
  await page.getByTestId('wz-finish-production-pick').locator('select').selectOption('new');
  await page.getByTestId('wz-finish-production-name').fill('Friday Show');
  await addToProductionFromFinish(page);
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });
  await settleDurableWrites(page);

  expect(await libraryNames(page)).toEqual(['Match Day Strap', 'Friday Strap']);
});

test('finish: a second walk under a name the library holds saves over it, and says so first', async ({
  page,
}) => {
  // SUPERSEDES the old half of the test above, which pinned TWO records under one name here.
  // Its own reason for wanting two was that a write-over would happen "with nothing anywhere
  // having said so" - and since 2026-09-08 two things on this very screen say so, because the
  // twin it preferred was itself the defect: Home showed two rows nobody could tell apart, and
  // a production silently moved its link from one to the other, detaching the graphic its cues
  // were built on (e2e/import-name-collision.spec.ts reproduces that in full). A saved
  // graphic's name is its identity, in the library exactly as it always was in the pool.
  await exportThenRewind(page, 'Match Day Strap');
  await page.getByTestId('wz-finish-name').fill('Match Day Strap');

  // Said on the name field, which every door on this step shares - the export door beside the
  // production one saves and leaves without asking anything.
  await expect(page.getByTestId('wz-finish-name-taken')).toContainText(
    'Your library already has a graphic called Match Day Strap',
  );

  await page.getByTestId('wz-finish-production-pick').locator('select').selectOption('new');
  await page.getByTestId('wz-finish-production-name').fill('Friday Show');
  // ...and again in the confirmation, which is the last thing read before the write.
  await page.getByTestId('wz-finish-production-go').click();
  await expect(page.getByTestId('wz-finish-production-confirm')).toContainText(
    'is saved over the version in your library',
  );
  await page.getByTestId('wz-finish-production-confirm-go').click();
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });
  await settleDurableWrites(page);

  expect(await libraryNames(page)).toEqual(['Match Day Strap']);
});

test('finish: the name reaches the exported package folder', async ({ page }) => {
  await toFinishStep(page);
  await page.getByTestId('wz-finish-name').fill('Match Day Strap');
  await page.getByTestId('wz-finish-export').click();
  await expect(page.getByTestId('export-window')).toBeVisible();

  // The point of the name field. For SPX and CasparCG the slug is the TEMPLATE FOLDER inside
  // the zip AND the template file's own name — what the operator picks from in the playout
  // server. Without it every package shipped under the design's catalog name ('hairline/…').
  const files = await page.evaluate(async () => {
    const { EXPORT_TARGETS } = await __noacgImport('/src/export/registry.ts');
    const { loadGraphics } = await __noacgImport('/src/model/library.ts');
    const spx = EXPORT_TARGETS.find((t) => t.id === 'spx')!;
    const zip = await spx.build(loadGraphics()[0].template, { sampleData: {} });
    return Object.keys(zip.files);
  });
  expect(files).toContain('match_day_strap/match_day_strap.html');
  expect(files.some((f) => f.startsWith('hairline/'))).toBe(false);
  
  await page.getByTestId('export-window').locator('.gallery-close').click();
  await expect(page.getByTestId('export-window')).toBeHidden();

  // The wizard remains open over the home page after closing the export window
  await expect(page.getByTestId('creation-wizard')).toBeVisible();

  // Close the wizard to reveal the home page and library
  await page.getByTestId('wz-home').click();
  await expect(page.getByTestId('creation-wizard')).toBeHidden();

  await page.locator('.home-nav button', { hasText: 'Graphics' }).click();
  await expect(page.locator('.lib-row')).toContainText('Match Day Strap');
});

test('export window: a saved graphic exports from the wizard without opening the editor', async ({ page }) => {
  await toFinishStep(page);
  await page.getByTestId('wz-finish-name').fill('Match Day Strap');
  await page.getByTestId('wz-finish-export').click();
  await page.getByTestId('export-window').locator('.gallery-close').click();
  await expect(page.getByTestId('export-window')).toBeHidden();

  // The user requested that closing the export window should return to the last step of template creation
  // instead of jumping to the home page.
  await expect(page.getByTestId('wz-finish-name')).toBeVisible();

  // Now manually close the wizard to return to the home page and verify the graphic is in the library.
  await page.getByTestId('wz-home').click();
  await expect(page.getByTestId('creation-wizard')).toBeHidden();

  // The home dashboard is a shelf now, not a table; open the Graphics section to see the full row.
  await page.locator('.home-nav button', { hasText: 'Graphics' }).click();

  // Export lives in the row's ⋯ menu (step 8's three-action rows).
  const row = page.locator('.lib-row', { hasText: 'Match Day Strap' });
  await row.getByTestId('row-menu').click();
  await row.getByTestId('export-graphic').click();
  const win = page.getByTestId('export-window');
  await expect(win).toBeVisible();
  await expect(win.locator('h2')).toContainText('Match Day Strap');
  await expect(win.locator('.status-ok')).toContainText('valid and ready to export');
  // Still on Home — this door never routes into the editor.
  await expect(page).toHaveURL(/#\/home/);
});

test('export window: navigating away closes it rather than stranding it over another page', async ({ page }) => {
  await toFinishStep(page);
  await page.getByTestId('wz-finish-export').click();
  await expect(page.getByTestId('export-window')).toBeVisible();

  // The window holds a snapshot of ONE graphic; a route change is how it would otherwise
  // outlive the surface it was opened from. (The export landing now REPLACES history rather
  // than pushing, so within this flow there is no Back entry left to strand it over — any
  // route change must still close it.) The wizard's own create→navigate→open hop happens in
  // a single batched tick and must NOT trip this.
  await page.evaluate(() => {
    window.location.hash = '#/home/productions';
  });
  await expect(page.getByTestId('export-window')).toBeHidden();
});

test('finish: both doors are whole and above the fold on a short laptop', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await toFinishStep(page);

  // The doors are the LAST thing on the step, so every block above them that spends a line
  // pushes the only two controls the step exists for out of sight.
  // The feedback button now adds height, making the container scroll, but the doors must still clear the fold.
  const port = (await page.locator('.wz-step').boundingBox())!;
  for (const id of ['wz-finish-production-go', 'wz-finish-export']) {
    const box = (await page.getByTestId(id).boundingBox())!;
    expect(box.y + box.height, `${id} clears the fold`).toBeLessThanOrEqual(port.y + port.height + 0.5);
    // Whole, not merely started: a door showing its title and nothing else is the shipped bug.
    const hint = (await page.getByTestId(id).locator('.hint').boundingBox())!;
    expect(hint.y + hint.height, `${id}'s copy is not clipped`).toBeLessThanOrEqual(port.y + port.height + 0.5);
  }
});

test('style step: size and position collapse behind a disclosure', async ({ page }) => {
  await page.goto('/app');
  await expect(page.getByTestId('creation-wizard')).toBeVisible();
  await page.locator('[data-entry="template"]').click();
  await page.locator('.wz-variant').first().click();
  await page.getByRole('button', { name: 'Next →' }).click(); // Fields
  await page.getByRole('button', { name: 'Next →' }).click(); // Style

  const more = page.getByTestId('wz-size-position');
  await expect(more).toBeVisible();
  // A closed <details> is defeated by ANY author rule setting `display` on its children, and
  // both wizard disclosures wrap flex rows — so assert the CONTENT is really collapsed rather
  // than trusting the open attribute. `toBeVisible` cannot see this; the box can.
  const zones = page.locator('.wz-zones');
  expect(await zones.evaluate((el) => el.getBoundingClientRect().height)).toBe(0);

  await more.locator('summary').click();
  expect(await zones.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThan(0);

  // Choices made in there are named on the collapsed summary, so nothing set is ever hidden
  // without a trace.
  await page.locator('.wz-zone').first().click();
  await expect(more.locator('summary')).toContainText('top left');
});

test('browse step: the filter disclosure actually collapses', async ({ page }) => {
  await page.goto('/app');
  await expect(page.getByTestId('creation-wizard')).toBeVisible();
  await page.locator('[data-entry="template"]').click();

  // ONE disclosure now, at every width — the specialist facets used to sit in a `More filters`
  // <details> nested inside a phone-only drawer, so a desktop reader met five rows of facets
  // before the first design. This still measures the same regression it always did: the rows
  // are `display: flex`, and any author rule setting `display` on a disclosure's children
  // beats the UA rule that hides them — which is how "collapsed" once rendered in full.
  const rows = page.locator('.wz-browse-more .wz-filter-row');
  // Measured HEIGHT, not toBeVisible(): visibility is blind to a collapsed ancestor.
  expect(await rows.first().evaluate((el) => el.getBoundingClientRect().height)).toBe(0);
  await page.locator('.wz-browse-drawer-btn').click();
  expect(await rows.first().evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThan(0);
});

test('browse step: canvas format stays reachable with the mobile filter drawer shut', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/app');
  await expect(page.getByTestId('creation-wizard')).toBeVisible();
  await page.locator('[data-entry="template"]').click();

  // Aspect/Resolution/FPS narrow NOTHING (browseTemplates never reads them), so they must not
  // sit behind a control labelled "Filters" — a phone user going vertical would have to open
  // a filter drawer to make a decision that filters nothing.
  await expect(page.locator('.wz-browse-drawer-btn')).toBeVisible();
  await expect(page.locator('.wz-browse-filters')).toBeHidden();
  const format = page.locator('.wz-browse-format');
  await expect(format).toBeVisible();
  await expect(format.locator('select').first()).toBeVisible();
  await format.locator('select').first().selectOption('9:16');
  await expect(format.locator('select').nth(1)).toContainText('Vertical');
});

// ── THE DOORS AS THEY BEHAVE TODAY, PINNED BEFORE THEY BECOME ONE MODULE ────────────────────
// docs/work-specs/wizard-structure/spec.md sections 3.2 and 4. The doors are about to share one
// implementation, and the risky part is ORDER: which write lands first, when the reader is moved,
// and what a failure leaves behind. Writes are held or refused per storage key below, so each
// journey can stand in the moment between two writes and look.

/** One switch over IndexedDB writes, installed before the first load: `hold` keeps every write
 *  of a key waiting (its transaction stays open) until released; `refuse` fails them as a full
 *  disk would. Keys are the durable store's (`spx-gfx-graphics`, `spx-gfx-shows`). */
async function armWriteSwitch(page: Page): Promise<void> {
  await page.addInitScript(() => {
    // Guarded whole: the script also runs in the sandboxed preview frames (e2e/_storage.ts).
    try {
      if (typeof IDBObjectStore === 'undefined') return;
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function heldPut(this: IDBObjectStore, ...args: unknown[]) {
        const w = window as unknown as { __wzHold?: string; __wzRefuse?: string };
        const key = String(args[1] ?? '');
        if (w.__wzRefuse && key.startsWith(w.__wzRefuse)) {
          const e = new Error('The browser storage quota is exhausted.');
          e.name = 'QuotaExceededError';
          throw e;
        }
        const request = (put as (...a: unknown[]) => IDBRequest).apply(this, args);
        if (w.__wzHold && key.startsWith(w.__wzHold)) {
          // A transaction commits once it has no request left, so it is kept busy until release.
          const spin = () => {
            if (w.__wzHold) this.count().onsuccess = spin;
          };
          spin();
        }
        return request;
      } as typeof IDBObjectStore.prototype.put;
    } catch {
      /* nothing to install here */
    }
  });
}

async function setWriteSwitch(page: Page, value: { hold?: string; refuse?: string }): Promise<void> {
  await page.evaluate((v) => {
    const w = window as unknown as { __wzHold?: string; __wzRefuse?: string };
    w.__wzHold = v.hold;
    w.__wzRefuse = v.refuse;
  }, value);
}

/** The library's names and, per production name, the names in its rundown. */
async function saved(page: Page): Promise<{ library: string[]; rundowns: Record<string, string[]> }> {
  return page.evaluate(async () => {
    const { loadGraphics } = await __noacgImport('/src/model/library.ts');
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return {
      library: loadGraphics().map((g) => g.name),
      rundowns: Object.fromEntries(loadShows().map((s) => [s.name, s.graphics.map((g) => g.name)])),
    };
  });
}

test('production door: the library record lands first, and nothing moves until the rundown has', async ({ page }) => {
  await armWriteSwitch(page);
  await toFinishStep(page);
  await page.getByTestId('wz-finish-name').fill('Guest Strap');
  await page.getByTestId('wz-finish-production-name').fill('Friday Show');
  await settleDurableWrites(page);
  await setWriteSwitch(page, { hold: 'spx-gfx-shows' });
  await addToProductionFromFinish(page);

  // The production's first write is held: the graphic is already in the library, the rundown
  // has no row yet, and the reader is still on Finish.
  await expect.poll(() => saved(page)).toEqual({ library: ['Guest Strap'], rundowns: { 'Friday Show': [] } });
  await expect(page).toHaveURL(/#\/new\/step\/finish$/);
  await expect(page.getByTestId('wz-finish-name')).toBeVisible();

  await setWriteSwitch(page, {});
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });
  expect(await saved(page)).toEqual({ library: ['Guest Strap'], rundowns: { 'Friday Show': ['Guest Strap'] } });
});

test('production door: a refused rundown write names the retry and leaves the reader on Finish', async ({ page }) => {
  await armWriteSwitch(page);
  await page.goto('/app');
  await expect(page.getByTestId('creation-wizard')).toBeVisible();
  await page.evaluate(async () => {
    const { createShowNamed } = await __noacgImport('/src/model/shows.ts');
    createShowNamed('Old Show');
  });
  await settleDurableWrites(page);
  await toFinishStep(page);
  await page.getByTestId('wz-finish-name').fill('Guest Strap');
  await expect(page.getByTestId('wz-finish-production').locator('option:checked')).toContainText('Old Show');
  await setWriteSwitch(page, { refuse: 'spx-gfx-shows' });
  await addToProductionFromFinish(page);

  const alert = page.getByTestId('storage-alert');
  await expect(alert).toBeVisible();
  await expect(page.getByTestId('storage-alert-action')).toContainText('Adding “Guest Strap” to “Old Show”');
  await expect(alert).toContainText('press “Add to the production” again');
  await expect(page).toHaveURL(/#\/new\/step\/finish$/);
  await expect(page.getByTestId('creation-wizard')).toBeVisible();
  expect(await saved(page)).toEqual({ library: ['Guest Strap'], rundowns: { 'Old Show': [] } });
});

test('export door: a refused save still opens the export window, over the unsaved graphic', async ({ page }) => {
  await armWriteSwitch(page);
  await toFinishStep(page);
  await page.getByTestId('wz-finish-name').fill('Guest Strap');
  await setWriteSwitch(page, { refuse: 'spx-gfx-graphics' });
  await page.getByTestId('wz-finish-export').click();

  await expect(page.getByTestId('storage-alert-action')).toContainText('Guest Strap');
  await expect(page.getByTestId('export-window')).toBeVisible();
  await expect(page.getByTestId('creation-wizard')).toBeVisible();
  expect((await saved(page)).library).toEqual([]);
});

test('production door pressed twice while its save is held: one production (R7)', async ({ page }) => {
  // Decided in S1c (spec section 3.1, R7): a second press while the first is still on its way
  // adds nothing, as the entry's New production. One press, one production.
  await armWriteSwitch(page);
  await toFinishStep(page);
  await page.getByTestId('wz-finish-name').fill('Guest Strap');
  await page.getByTestId('wz-finish-production-name').fill('Friday Show');
  await settleDurableWrites(page);
  await setWriteSwitch(page, { hold: 'spx-gfx-graphics' });
  await addToProductionFromFinish(page);
  await expect.poll(async () => (await saved(page)).library).toEqual(['Guest Strap']);
  await addToProductionFromFinish(page);
  await setWriteSwitch(page, {});
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });
  await settleDurableWrites(page);

  const productions = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return loadShows().map((s) => [s.name, s.graphics.map((g) => g.name)]);
  });
  expect({ library: (await saved(page)).library, productions }).toEqual({
    library: ['Guest Strap'],
    productions: [['Friday Show', ['Guest Strap']]],
  });
});

test('after the export door there is nothing to walk back from: Back is an ordinary step', async ({ page }) => {
  await toFinishStep(page);
  await page.getByTestId('wz-finish-name').fill('Match Day Strap');
  await page.getByTestId('wz-finish-export').click();
  const win = page.getByTestId('export-window');
  await expect(win).toBeVisible();
  await win.locator('.gallery-close').click();
  // The door kept the wizard open on Finish: no walk ended, so nothing is offered back.
  await expect(page.getByTestId('wz-finish-name')).toBeVisible();
  await page.goBack();
  await expect(page.locator('.wz-dot.active')).toHaveText(/Animation/);
  await expect(page.getByTestId('wz-resume-confirm')).toHaveCount(0);
});

test('back onto a deep-linked walk restores it, and the link does not start it over (#1220)', async ({ page }) => {
  // A walk begun from `#/new/<id>` keeps the design in every step URL it pushes, so Back off the
  // production page reopens the wizard on a step URL that is ALSO a deep link. The open that
  // restores the walk must not then let the link replace it with a fresh pick on Fields.
  await page.goto('/app#/new/lt01');
  await expect(page.locator('.wz-dot.active')).toHaveText(/Fields/);
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Next →' }).click();
  await page.getByTestId('wz-finish-name').fill('Guest Strap');
  await page.getByTestId('wz-finish-production-name').fill('Friday Show');
  await addToProductionFromFinish(page);
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });

  await page.goBack();
  const warn = page.getByTestId('wz-resume-confirm');
  await expect(warn).toBeVisible();
  await warn.getByTestId('wz-resume-confirm-go').click();
  await expect(warn).toBeHidden();
  await expect(page.locator('.wz-dot.active')).toHaveText(/Finish/);
  await expect(page.getByTestId('wz-finish-name')).toHaveValue('Guest Strap');
});

test('a plain #/new after the production door discards the finished walk', async ({ page }) => {
  await toFinishStep(page);
  await page.getByTestId('wz-finish-name').fill('Guest Strap');
  await page.getByTestId('wz-finish-production-name').fill('Friday Show');
  await addToProductionFromFinish(page);
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });

  // The plain `#/new`, typed rather than reached through a door, so no guard can answer for it.
  await page.evaluate(() => {
    window.location.hash = '#/new';
  });
  await expect(page.locator('[data-entry="template"]')).toBeVisible();
  await expect(page.getByTestId('confirm-switch')).toHaveCount(0);
  await expect(page.getByTestId('wz-resume-confirm')).toHaveCount(0);

  // So Back past the production onto a step of that walk opens it fresh, with no offer: the
  // same press made before the discard raises the warning (the Back-after-create test above).
  await page.goBack();
  await expect(page.getByTestId('production-page')).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId('wz-stepcount')).toHaveText(/Step\s*5\s*\/\s*6/);
  await expect(page.getByTestId('wz-resume-confirm')).toHaveCount(0);
});

test('a kit save held across a close outlives it: the next walk waits for it, then it lands', async ({ page }) => {
  // Decided in S1c (spec section 1.3, S5): `kitBusy` belongs to the set save, not to the walk.
  // Its own end clears it, so no second set save starts while one is still writing, whichever
  // walk is on screen; and when the held save ends, its landing still moves the reader.
  await armWriteSwitch(page);
  await page.goto('/app');
  await expect(page.getByTestId('creation-wizard')).toBeVisible();
  const go = page.getByTestId('kit-finish-production-go');
  /** From Entry: a two-graphic kit, built, on its hub. */
  const buildShortKit = async () => {
    await page.locator('[data-entry="template"]').click();
    await page.locator('[data-build-mode="kit"]').click();
    await page.locator('[data-kit="ceremony"]').click();
    await expect(page.getByTestId('kit-detail')).toBeVisible();
    const items = page.locator('[data-testid="kit-contents"] [data-kit-item]');
    const total = await items.count();
    for (let i = 2; i < total; i++) await items.nth(i).uncheck();
    await page.locator('.wz-next').click();
    await expect(page.getByTestId('kit-finish')).toBeVisible();
  };
  await buildShortKit();
  await settleDurableWrites(page);
  await setWriteSwitch(page, { hold: 'spx-gfx-graphics' });
  await go.click();
  await expect(go).toBeDisabled();

  // Left mid-save, and a fresh walk opened over it: that walk's kit doors wait too.
  await page.getByTestId('wz-home').click();
  await expect(page.getByTestId('home-page')).toBeVisible();
  await page.locator('[data-door="new-graphic"]').click();
  await page.getByTestId('confirm-switch').getByTestId('switch-discard').click();
  await buildShortKit();
  await expect(go).toBeDisabled();

  // The first save ends, and its landing takes the reader to the production it made.
  await setWriteSwitch(page, {});
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });
});
