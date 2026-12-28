// covers: src/components/home/{ProductionPage,ActionArranger}.tsx
// covers: src/components/home/CueEditor.tsx
// covers: src/styles/playout-dashboard.css
// covers: src/control/playoutSession.ts, src/control/productionDataSession.ts, src/components/home/useStorePart.ts
// covers: src/components/home/{CueActions,LiveCard}.tsx, src/components/home/strayPress.ts, src/control/liveCard.ts, src/styles/live-card.css
// covers: src/control/graphicVerbs.ts, src/control/verbDispatch.ts, src/control/verbView.ts, src/control/{takesOut,pinChips}.ts
// covers: src/components/home/CueRundown.tsx, src/model/profile.ts
// covers: src/control/cueDraft.ts
// focus

import { test, expect, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { settleDurableWrites } from './_durable';
import { refuseNextProductionSave } from './_storage';
import { parkFocusOffControls } from './_keys';

// LIVE ACTIONS FIRST (docs/research/control-surfaces-review-2026-10-02 slice 4; the AC of the
// backlog item it closed, "the Playout page buries live actions"). A graphic that declares
// ⚡ actions is operated through them, so on the Playout page they sit straight under the monitors
// and the setup fields come after them, foldable. Measured at the laptop size the backlog item
// was filed at, 1600x900, where the hockey scorebug's clock and goal buttons used to sit below
// twelve inputs and the answer board's Reveal row was cut by the fold under eight.
//
// COMPACT (owner, 2026-10-03: "use the space efficiently, so we don't get long vertical pages ...
// the button texts should be short and to the point"). The block has no sentence under its head and
// one on-air status, and its sections sit side by side, so its HEIGHT is pinned here: the duel
// score and the quiz in under 100 px, the twelve-action hockey scorebug, figures too, in under 150.

test.use({ viewport: { width: 1600, height: 900 } });

/** A production holding one catalog graphic, opened on its Playout page. */
async function catalogProduction(page: Page, variant: string, name: string): Promise<void> {
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const id = await page.evaluate(
    async ({ variant, name }) => {
      const { variantById } = await __noacgImport('/src/templates/catalog.ts');
      const { createGraphic } = await __noacgImport('/src/model/library.ts');
      const shows = await __noacgImport('/src/model/shows.ts');
      const tpl = variantById(variant)!.create({});
      const { doc, error } = createGraphic(tpl, { name });
      if (error) throw new Error(error);
      const show = shows.createShowNamed(`${name} show`);
      shows.addGraphicToShow(show.id, tpl, { graphicId: doc!.id });
      return show.id;
    },
    { variant, name },
  );
  await settleDurableWrites(page);
  await page.goto(`/app#/production/${id}`);
  await expect(page.getByTestId('production-page')).toBeVisible();
}

/** How many rows the block's buttons sit in, and how tall the block is. */
async function blockRows(page: Page): Promise<{ rows: number; height: number }> {
  return page.getByTestId('live-block').evaluate((el) => {
    const tops = new Set([...el.querySelectorAll('button.pd-action')].map((b) => Math.round(b.getBoundingClientRect().top)));
    return { rows: tops.size, height: el.getBoundingClientRect().height };
  });
}

/** Where each action button sits, by event. */
async function slots(page: Page, within = 'cue-actions'): Promise<Record<string, { x: number; y: number; width: number }>> {
  return page.getByTestId(within).evaluate((el) =>
    Object.fromEntries(
      [...el.querySelectorAll<HTMLElement>('button[data-testid^="cue-action-"]')].map((b) => {
        const r = b.getBoundingClientRect();
        return [b.dataset.testid!, { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width) }];
      }),
    ),
  );
}

/** Everything on the card that works while its buttons are edited stands where it stood. */
async function editingMovesNothing(card: Locator, where: string): Promise<void> {
  const places = () =>
    card.evaluate((el) =>
      [...el.querySelectorAll<HTMLElement>('.pd-card-row :is(button, .pd-card-value, .pd-card-state, .pd-card-team-name)')]
        .filter((b) => !b.closest('.pd-card-section, .pd-actions-more, .pd-card-reset'))
        .map((b) => {
          const r = b.getBoundingClientRect();
          return [b.dataset.testid ?? b.textContent, Math.round(r.x - el.getBoundingClientRect().x), Math.round(r.y - el.getBoundingClientRect().y), Math.round(r.width)];
        }),
    );
  const before = await places();
  await card.getByTestId('cue-actions-arrange').click();
  await expect(card.getByTestId('cue-actions-arranging')).toBeVisible();
  await expect(card.locator('.pd-card-row .pd-action:visible')).toHaveCount(0);
  expect(await places(), where).toEqual(before);
  await card.getByTestId('cue-actions-arrange').click();
  await expect(card.getByTestId('cue-actions-arranging')).toHaveCount(0);
  expect(await places(), where).toEqual(before);
}

/** Whether the element is wholly on screen, inside the control area's scroller too. */
async function onScreen(page: Page, testId: string): Promise<void> {
  await expect(page.getByTestId(testId)).toBeInViewport({ ratio: 1 });
}

test('the hockey scorebug: its clock and goal buttons show without scrolling, above the setup fields', async ({ page }) => {
  test.setTimeout(90_000);
  // The benchmark's agent-made package (cj-bench 2026-10-02, b2-hockey), imported the way a user
  // brings an agent's zip in: Import graphics, then straight into a new production.
  await page.goto('/app#/new');
  await page.getByText('Import graphics', { exact: true }).first().click();
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'hockey-scorebug.zip',
    mimeType: 'application/zip',
    buffer: readFileSync('e2e/fixtures/agent-made/hockey-scorebug.zip'),
  });
  await page.getByRole('button', { name: 'Next →' }).click();
  await page.getByPlaceholder('Untitled production').fill('Hockey night');
  await page.getByTestId('wz-finish-production-go').click();
  await page.getByRole('button', { name: 'Add it and go there' }).click();
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 15_000 });

  // THE ORDER: the ⚡ block before the editor, in the one scroller, with nothing scrolled.
  const actions = page.getByTestId('cue-actions');
  await expect(actions).toBeVisible();
  const area = page.getByTestId('control-area');
  expect(await area.evaluate((el) => el.scrollTop)).toBe(0);
  const actionsTop = (await actions.boundingBox())!.y;
  const editorTop = (await page.getByTestId('cue-editor').boundingBox())!.y;
  expect(actionsTop, 'the live actions come before the setup fields').toBeLessThan(editorTop);

  // THE AC: the buttons pressed all game, wholly on screen at 1600x900.
  for (const id of ['clockStart', 'clockStop', 'goalA', 'goalB']) await onScreen(page, `cue-action-${id}`);
  // COMPACT: a line per team, the clock's and the game's buttons in two rows under them, and no sentence.
  // Its three figures stand in the same lines; they had a block of their own under a 140 px one.
  const hockey = await blockRows(page);
  expect(hockey.rows, 'two teams, and ten other hockey actions in two rows').toBe(4);
  expect(hockey.height, 'the whole card, its figures too').toBeLessThan(150);
  await expect(actions.locator('p')).toHaveCount(0);

  // Take it, start the clock, score: the presses work from where they now sit.
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('cue-action-clockStart')).toBeEnabled();
  await page.getByTestId('cue-action-clockStart').click();
  await expect(page.getByTestId('machine-state-chip')).toContainText(/running/i);

  // THE SETUP FOLD: folded, the fields are gone from the column and the bar reads back what is
  // set; unfolded, they are back with their values.
  const fold = page.getByTestId('cue-fields-fold');
  await expect(fold).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('cue-field-f0')).toBeVisible();
  await fold.click();
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('cue-field-f0')).toHaveCount(0);
  await expect(page.getByTestId('cue-fields-summary')).toContainText('HOME');
  await fold.click();
  await expect(page.getByTestId('cue-field-f0')).toHaveValue('HOME');

  // Folded again, with another graphic on its layer: the row's number unfolds them, to the layer's
  // own setting (#4552).
  await fold.click();
  await page.evaluate(async () => {
    const S = await __noacgImport('/src/model/shows.ts');
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const show = S.loadShows().find((s) => s.name === 'Hockey night')!;
    S.addGraphicToShow(show.id, variantsFor('lower-third')[0].create({}));
    const [bug, strap] = S.loadShows().find((s) => s.id === show.id)!.graphics;
    S.setShowGraphicLayer(show.id, strap.id, S.graphicLayer(bug));
    await new Promise((resolve) => setTimeout(resolve));
  });
  await expect(page.getByTestId('cue-field-f0')).toHaveCount(0);
  await page.getByTestId('cue-list').locator('.pd-cue').first().getByTestId('cue-layer').click();
  await expect(page.getByTestId('layer-clash-fix')).toBeFocused();
});

test('the answer board quiz: every answer action shows without scrolling', async ({ page }) => {
  // qz02, the "Pick, then lock" answer board: the review's shot of it at 1600x900 had its Reveal
  // row cut by the fold under eight setup fields.
  await catalogProduction(page, 'qz02', 'House Quiz');
  for (const id of ['cue-action-select', 'cue-action-lock', 'cue-action-judge']) await onScreen(page, id);
  const quiz = await blockRows(page);
  expect(quiz.rows, 'the five quiz actions sit in one row').toBe(1);
  expect(quiz.height).toBeLessThan(100);
  const actionsTop = (await page.getByTestId('cue-actions').boundingBox())!.y;
  const editorTop = (await page.getByTestId('cue-editor').boundingBox())!.y;
  expect(actionsTop).toBeLessThan(editorTop);
  // Reset sits beside Edit buttons: one press, no list to open (#2181).
  await expect(page.getByTestId('cue-actions-reset')).toBeVisible();
  await expect(page.getByTestId('cue-actions-recovery')).toHaveCount(0);
});

test('a graphic with no actions keeps today\'s panel: the editor first, no fold, no actions block', async ({ page }) => {
  await catalogProduction(page, 'lt01', 'Hairline');
  await expect(page.getByTestId('cue-editor')).toBeVisible();
  await expect(page.getByTestId('cue-actions')).toHaveCount(0);
  await expect(page.getByTestId('cue-fields-fold')).toHaveCount(0);
  // The editor is the first block of the control area, right under the monitors.
  const first = await page.getByTestId('control-area').evaluate((el) =>
    (Array.from(el.children).find(child => child.getBoundingClientRect().height > 0) as HTMLElement | undefined)?.dataset.testid);
  expect(first).toBe('cue-editor');
});

test('» Next names its target: the answer board at Question reads Reveal correct, and last step once revealed', async ({ page }) => {
  // The 2026-09-30 finding that Next on a quiz "jumps to the last step", explained rather than
  // changed: the answer board's default path goes Question, then Reveal, by declaration (slice 2
  // of the control-surfaces review). The button now says so before it is pressed.
  await catalogProduction(page, 'qz02', 'House Quiz');
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('machine-state-chip')).toHaveText('Question');
  await expect(page.getByTestId('verb-next-target')).toHaveText('Reveal correct');
  await page.getByTestId('cue-action-judge').click();
  await expect(page.getByTestId('machine-state-chip')).toHaveText('Reveal');
  await expect(page.getByTestId('verb-next-target')).toHaveText('last step');
  await expect(page.getByTestId('verb-next')).toBeDisabled();
});

test('the duel score: compact, and its point buttons name the players ON AIR', async ({ page }) => {
  test.setTimeout(60_000);
  // sb26, the two-player score whose long labels ("Take one back from player 1") the owner looked
  // at on 2026-10-03.
  await catalogProduction(page, 'sb26', 'Duel');
  const actions = page.getByTestId('cue-actions');
  const chip = page.getByTestId('machine-state-chip');
  const pointA = page.getByTestId('cue-action-pointA');
  const pointB = page.getByTestId('cue-action-pointB');

  // ONE status: no "act on air" beside it and no sentence under the head.
  await expect(page.getByTestId('live-card-state')).toHaveText('Off air');
  await expect(actions).not.toContainText('act on air');
  await expect(actions.locator('p')).toHaveCount(0);
  // Nothing on air yet: the buttons read the fallbacks, never the editor's names.
  await expect(pointA).toHaveAccessibleName('+1 P1');
  await expect(pointB).toHaveAccessibleName('+1 P2');

  await page.getByTestId('verb-take').click();
  await expect(chip).toContainText('Live');
  // Short words, each player's own beside the name, and the match's own two last.
  await expect(actions.locator('button.pd-action')).toHaveText(['+1', '−1', '+1', '−1', 'Final', 'Reset 0-0']);
  const duel = await blockRows(page);
  expect(duel.height).toBeLessThan(100);
  const before = await slots(page);
  expect(before['cue-action-pointA'].y).toBeLessThan(before['cue-action-pointB'].y);
  // The hover still says what the press does, with the name whole.
  await expect(pointA).toHaveAttribute('title', /\+1 ALEX on the live graphic and moves Score 1 with it/);

  // AN UNSENT EDIT IS NEVER READ: the audience still sees ALEX, so the button still says ALEX.
  const name1 = page.getByTestId('cue-field-f0');
  await name1.fill('ALEXANDRA THE GREAT');
  await expect(page.getByTestId('cue-unsent')).toBeVisible();
  await expect(pointA).toHaveAccessibleName('+1 ALEX');
  // Sent, it reads the new name at once, and NOTHING MOVES: the button shows its word only, and the
  // hover carries the name whole.
  await page.getByTestId('verb-update').click();
  await expect(pointA).toHaveAccessibleName('+1 ALEXANDRA THE GREAT');
  await expect(pointA).toHaveAttribute('title', /ALEXANDRA THE GREAT/);
  expect(await slots(page)).toEqual(before);
  expect(await pointA.evaluate((b) => b.scrollWidth <= b.clientWidth), 'the word is read whole').toBe(true);

  // Two players with one name stay apart: P1 SAM and P2 SAM.
  await name1.fill('SAM');
  await page.getByTestId('verb-update').click();
  await expect(pointA).toHaveAccessibleName('+1 P1 SAM');
  await expect(pointB).toHaveAccessibleName('+1 P2 SAM');
  await expect(page.getByTestId('cue-action-undoB')).toHaveAccessibleName('−1 P2 SAM');
  // An empty name on air reads its fallback.
  await name1.fill('');
  await page.getByTestId('verb-update').click();
  await expect(pointA).toHaveAccessibleName('+1 P1');
  await expect(pointB).toHaveAccessibleName('+1 SAM');
  expect(await slots(page)).toEqual(before);

  // The press still scores the player it names.
  await pointB.click();
  await expect(page.getByTestId('cue-field-f3')).toHaveValue('1');

  // A RENAME WINS: the operator's word stays when the name on air changes.
  await page.getByTestId('cue-actions-arrange').click();
  await page.getByTestId('arrange-name-pointB').fill('Goal right');
  await page.getByTestId('arrange-name-pointB').press('Enter');
  await page.getByTestId('cue-actions-arrange').click();
  await expect(pointB).toHaveAccessibleName('Goal right');
  await page.getByTestId('cue-field-f2').fill('BEA');
  await page.getByTestId('verb-update').click();
  await expect(page.getByTestId('cue-action-undoB')).toHaveAccessibleName('−1 BEA');
  await expect(pointB).toHaveAccessibleName('Goal right');
});

// THE CARD (#4685): a player's row says the name once, with the figure and the buttons beside it.
test('the live card: a row per player with name, figure and buttons, and nothing moves on air', async ({ page }) => {
  test.setTimeout(60_000);
  await catalogProduction(page, 'sb26', 'Duel');
  const card = page.getByTestId('live-block');
  const players = card.getByTestId('live-card-team');
  const state = card.getByTestId('live-card-state');
  const pointA = card.getByTestId('cue-action-pointA');
  const height = async () => Math.round((await card.boundingBox())!.height);
  const read = async () => ({ height: await height(), slots: await slots(page, 'live-block') });

  // Off air: what a Take would send, and every press greyed with its reason.
  await expect(state).toHaveText('Off air');
  await expect(players).toHaveCount(2);
  await expect(players.nth(0)).toHaveAccessibleName('ALEX');
  await expect(card.getByTestId('live-value-f1')).toHaveText('0');
  await expect(pointA).toBeDisabled();
  await expect(card.getByTestId('live-number-f1-up')).toHaveAttribute('title', /not on air/);
  const off = await read();
  expect(off.height, 'one card, with the figures, in little over two rows of buttons').toBeLessThan(90);

  await page.getByTestId('verb-take').click();
  // Unpublished, nothing here is on air, and the card says so as the rundown does.
  await expect(state).toContainText('Up, not live');
  await expect(pointA).toBeEnabled();
  expect(await read()).toEqual(off);

  // The button says its word only; the player's name is beside it, and in what a reader hears.
  await expect(pointA).toHaveText('+1');
  await expect(pointA).toHaveAccessibleName('+1 ALEX');
  await pointA.click();
  await expect(card.getByTestId('live-value-f1')).toHaveText('1');
  await card.getByTestId('live-number-f3-up').click();
  await expect(card.getByTestId('live-value-f3')).toHaveText('1');

  // The point plays its move and the plus corrects in silence: a finger's slip from one is not on the other.
  const [plus, point] = [(await card.getByTestId('live-number-f1-up').boundingBox())!, (await pointA.boundingBox())!];
  expect(point.x - plus.x - plus.width).toBeGreaterThanOrEqual(10);

  // An unsent name is not on the card; sent, however long, it moves nothing.
  const name1 = page.getByTestId('cue-field-f0');
  await name1.fill('ALEXANDRA THE GREAT OF THE NORTHERN HALL');
  await expect(page.getByTestId('cue-unsent')).toBeVisible();
  await expect(players.nth(0)).toHaveAccessibleName('ALEX');
  await page.getByTestId('verb-update').click();
  await expect(players.nth(0)).toHaveAccessibleName('ALEXANDRA THE GREAT OF THE NORTHERN HALL');
  expect(await read()).toEqual(off);
  await name1.fill('SAM');
  await page.getByTestId('verb-update').click();
  await expect(players.nth(0)).toHaveAccessibleName('Player 1: SAM');
  await expect(players.nth(1)).toHaveAccessibleName('Player 2: SAM');
  // Two long names that begin alike are cut short, and what tells them apart is still read whole.
  await name1.fill('NORTHVIEW COMMUNITY RED');
  await page.getByTestId('cue-field-f2').fill('NORTHVIEW COMMUNITY BLUE');
  await page.getByTestId('verb-update').click();
  await expect(players.nth(1)).toHaveAccessibleName('NORTHVIEW COMMUNITY BLUE');
  const ends = card.locator('.pd-card-team-name .end');
  await expect(ends).toHaveText(['RED', 'BLUE']);
  for (const end of await ends.all()) expect(await end.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await read()).toEqual(off);

  // Pinned, the card has its own Out, and a double press on it leaves the graphic off.
  await card.getByTestId('live-pin').click();
  await card.getByTestId('live-block-out').dblclick();
  await expect(state).toHaveText('Off air');
  await expect(pointA).toBeDisabled();
  await page.waitForTimeout(600);
  await expect(state).toHaveText('Off air');

  // A second cue of the pinned graphic, under its own name and with a long figure. Which of them is meant
  // is not said, so no figure is shown; whichever goes up is named, and nothing moves.
  await page.evaluate(async () => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const show = shows.loadShows().find((s) => s.name === 'Duel show')!;
    const first = show.cues![0];
    shows.addShowCue(show.id, first.sourceId, { label: 'Second half', values: { ...first.values, f1: '124213' } });
  });
  const rows = page.getByTestId('cue-list').locator('.pd-cue');
  await expect(rows).toHaveCount(2);
  await expect(card.getByTestId('live-value-f1')).toHaveText('–');
  const two = await read();
  await rows.nth(1).locator('.pd-cue-label').click();
  await page.getByTestId('verb-take').click();
  await expect(card.locator('.pd-card-cue')).toHaveText('Second half');
  await expect(card.getByTestId('live-value-f1')).toHaveText('124213');
  expect(await card.getByTestId('live-value-f1').evaluate((v) => v.scrollWidth <= v.clientWidth), 'the figure is read whole').toBe(true);
  expect(await read()).toEqual(two);

  // Editing the buttons keeps the state, Out and the figures of what is up; only the buttons give way. The
  // press keeps the keyboard's place, and the card comes back with the new word.
  await card.getByTestId('cue-actions-arrange').press('Enter');
  await expect(card.getByTestId('cue-actions-arrange')).toBeFocused();
  await expect(card.getByTestId('cue-action-final')).toBeHidden();
  await expect(state).toContainText('Up, not live');
  await expect(card.getByTestId('live-block-out')).toBeEnabled();
  await card.getByTestId('live-number-f3-up').click();
  await expect(card.getByTestId('live-value-f3')).toHaveText('2');
  await page.getByTestId('arrange-name-final').fill('End the match');
  await page.getByTestId('arrange-name-final').press('Enter');
  await page.getByTestId('cue-actions-arrange').click();
  await expect(card.getByTestId('cue-action-final')).toHaveText('End the match');
});

test('the live card: one Pin brings a cue and its buttons, and Play and Out keep their places', async ({ page }) => {
  test.setTimeout(60_000);
  await catalogProduction(page, 'sb26', 'Duel');
  await page.evaluate(async () => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const show = shows.loadShows().find((s) => s.name === 'Duel show')!;
    const first = show.cues![0];
    shows.addShowCue(show.id, first.sourceId, { label: 'Second half', values: { ...first.values, f0: 'BEA' } });
    const tpl = variantById('lt01')!.create({});
    tpl.name = 'Strap';
    shows.addGraphicToShow(show.id, tpl, { graphicId: createGraphic(tpl, { name: 'Strap' }).doc!.id });
  });
  const rows = page.getByTestId('cue-list').locator('.pd-cue');
  await expect(rows).toHaveCount(3);
  const row = (name: string) => rows.filter({ has: page.getByText(name, { exact: true }) });
  const card = page.locator('[data-testid="live-block"][data-graphic="Sticker Score"]');
  const state = card.getByTestId('live-card-state');
  const plays = card.getByTestId('live-block-play');
  const out = card.getByTestId('live-block-out');
  const pinItem = async (name: string) => {
    await row(name).getByTestId('cue-menu').click();
    return page.getByTestId('cue-pin');
  };

  // The operator prepares the strap; the score is pinned from its row, by one word.
  await row('Strap').locator('.pd-cue-label').click();
  await expect(card).toHaveCount(0);
  const item = await pinItem('Sticker Score');
  await expect(item).toHaveText('Pin');
  const marked = rows.filter({ has: page.getByRole('img', { name: 'Pinned' }) }).locator('.pd-cue-label strong');
  await expect(marked).toHaveCount(0);
  await item.click();
  // Its row is marked, and the graphic's other cue, which has no Play on the page, is not.
  await expect(marked).toHaveText(['Sticker Score']);
  // Its buttons and its Play are one card, and it is no chip as well.
  await expect(card).toBeVisible();
  await expect(page.getByTestId('pin-chip')).toHaveCount(0);
  await expect(plays).toHaveText(['Play Sticker Score']);
  await expect(card.getByTestId('live-card-team').first()).toHaveAccessibleName('ALEX');

  // Play, pressed twice, puts it up once; the strap stays selected. Out, pressed twice, leaves it off.
  const places = async () => [await plays.first().boundingBox(), await out.boundingBox(), (await card.boundingBox())!.height];
  const before = await places();
  await plays.dblclick();
  await expect(state).toContainText('Up, not live');
  await expect(plays).toBeDisabled();
  await expect(plays).toHaveAttribute('title', /Out takes it off/);
  await expect(row('Strap')).toHaveClass(/\bselected\b/);
  expect(await places()).toEqual(before);
  const said = page.getByTestId('production-note');
  await expect(said).toHaveText('✓ Play now Sticker Score');
  await out.dblclick();
  await expect(state).toHaveText('Off air');
  // Beside "Nothing on air", the line of its Play would read as if it were up.
  await expect(said).toHaveCount(0);
  await page.waitForTimeout(600);
  await expect(state).toHaveText('Off air');
  expect(await places()).toEqual(before);

  // A second cue of it, pinned the same way: each Play says which, and one replaces the other.
  await (await pinItem('Second half')).click();
  await expect(plays).toHaveText(['Play Sticker Score', 'Play Second half']);
  await plays.nth(0).click();
  await expect(plays.nth(0)).toBeDisabled();
  await expect(plays.nth(1)).toBeEnabled();
  await plays.nth(1).click();
  await expect(plays.nth(0)).toBeEnabled();
  await expect(plays.nth(1)).toBeDisabled();
  await expect(card.getByTestId('live-card-team').first()).toHaveAccessibleName('BEA');

  // A strap has no buttons, so pinned it is the chip it always was.
  await (await pinItem('Strap')).click();
  await expect(page.getByTestId('pin-chip')).toHaveCount(1);
  // It says its state in words, and unpublished it is on no output.
  const strap = page.getByTestId('pin-state');
  await expect(strap).toHaveAccessibleName('Off air');
  await page.getByTestId('pin-play').click();
  await expect(strap).toHaveAccessibleName('Up, not live');
  await page.getByTestId('pin-out').click();
  await expect(strap).toHaveAccessibleName('Off air');

  await expect(marked).toHaveCount(3);
  // Unpinning one cue keeps the card for the other. The card's own pin takes the rest, and says so.
  const unpin = await pinItem('Sticker Score');
  await expect(unpin).toHaveText('Unpin');
  await unpin.click();
  // What is up is Second half, and the one Play left says which cue it is. Another is pinned than is up.
  await expect(plays).toHaveText(['Play Second half']);
  await expect(marked).toHaveText(['Second half', 'Strap']);
  await row('Sticker Score').locator('.pd-cue-label').click();
  await page.getByTestId('verb-take').click();
  await expect(card.locator('.pd-card-cue')).toHaveText('Sticker Score');
  await expect(plays).toHaveText(['Play Second half']);
  await expect(plays).toBeEnabled();
  // An unpin storage refused is said to be not saved, never done.
  await settleDurableWrites(page);
  await refuseNextProductionSave(page);
  await card.getByTestId('live-pin').click();
  await expect(page.getByTestId('production-note')).toContainText('The pin was not saved');
  await expect(plays).toHaveText(['Play Second half']);
  await card.getByTestId('live-pin').click();
  await expect(card.getByTestId('live-block-play')).toHaveCount(0);
  await expect(page.getByTestId('production-page')).toContainText('Unpinned Sticker Score, Second half');
  await expect(page.getByTestId('pin-chip')).toHaveCount(1);
  await expect(await pinItem('Second half')).toHaveText('Pin');
  await page.keyboard.press('Escape');

  // On the narrowest phone the bar's Next stands whole beside Out, not under it.
  await page.setViewportSize({ width: 320, height: 760 });
  const next = page.getByTestId('verb-next');
  await expect.poll(() => next.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const [step, off] = [(await next.boundingBox())!, (await page.getByTestId('verb-out').boundingBox())!];
  expect(step.x + step.width).toBeLessThanOrEqual(off.x);
});

// Unpinning with nothing on air takes the card away at once and the one below moves up into its place.
test('a quick series of presses on Unpin stops there: it never reaches what moved up, and Space takes nothing', async ({ page }) => {
  await catalogProduction(page, 'sb26', 'Duel');
  await page.evaluate(async () => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const show = shows.loadShows().find((s) => s.name === 'Duel show')!;
    for (const [variant, name] of [['sb26', 'Final'], ['lt01', 'Strap'], ['lt01', 'Guest'], ['lt01', 'Host']]) {
      const tpl = variantById(variant)!.create({});
      tpl.name = name;
      shows.addGraphicToShow(show.id, tpl, { graphicId: createGraphic(tpl, { name }).doc!.id });
    }
  });
  const rows = page.getByTestId('cue-list').locator('.pd-cue');
  await expect(rows).toHaveCount(5);
  const row = (name: string) => rows.filter({ has: page.getByText(name, { exact: true }) });
  const marked = rows.filter({ has: page.getByRole('img', { name: 'Pinned' }) }).locator('.pd-cue-label strong');
  await row('Host').locator('.pd-cue-label').click();
  for (const name of ['Sticker Score', 'Final', 'Strap', 'Guest']) {
    await row(name).getByTestId('cue-menu').click();
    await page.getByTestId('cue-pin').click();
  }
  await expect(marked).toHaveText(['Sticker Score', 'Final', 'Strap', 'Guest']);
  const cards = page.getByTestId('live-block');
  await expect(cards).toHaveCount(2);
  await expect(page.getByTestId('pin-chip')).toHaveCount(2);
  const middle = async (what: Locator) => {
    const box = (await what.boundingBox())!;
    return [box.x + box.width / 2, box.y + box.height / 2] as const;
  };

  // Another card's pin is under the pointer after the first press. The series ends at the first.
  const at = await middle(cards.first().getByTestId('live-pin'));
  for (let press = 0; press < 5; press++) {
    await page.mouse.click(...at);
    await page.waitForTimeout(120);
  }
  await expect(marked).toHaveText(['Final', 'Strap', 'Guest']);
  expect(await middle(cards.first().getByTestId('live-pin'))).toEqual(at);
  // A press elsewhere is taken at once, and there too once the moment is over.
  await page.waitForTimeout(800);
  await page.mouse.click(...at);
  await expect(marked).toHaveText(['Strap', 'Guest']);

  // The cross of a deleted cue's chip, the same: the next chip moves up with its Play.
  await row('Strap').getByTestId('cue-menu').click();
  await page.getByTestId('delete-cue').click();
  const chips = page.getByTestId('pin-chip');
  const cross = await middle(page.getByTestId('pin-unpin'));
  await page.mouse.dblclick(...cross);
  await expect(chips).toHaveCount(1);
  await page.waitForTimeout(800);
  await expect(chips.getByTestId('pin-state')).toHaveAccessibleName('Off air');

  // From the keyboard the focus falls to the page, where Space is Take.
  await row('Sticker Score').getByTestId('cue-menu').click();
  await page.getByTestId('cue-pin').click();
  await page.waitForTimeout(800);
  await cards.getByTestId('live-pin').focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await expect(marked).toHaveText(['Guest']);
  await page.waitForTimeout(800);
  await expect(row('Host')).not.toHaveClass(/\b(on-air|up-here)\b/);
  await expect(page.getByTestId('verb-take')).not.toContainText('TAKE OFF');
  await page.keyboard.press('Space');
  await expect(page.getByTestId('verb-take')).toContainText('TAKE OFF');
});

// Its teams are known from its buttons alone ("Goal {team}"): the card kept no team, and no place, without them.
test('editing the buttons moves neither Out nor a figure, on a board whose teams only its buttons name', async ({ page }) => {
  await catalogProduction(page, 'sb26', 'Duel');
  await page.evaluate(async () => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const show = shows.loadShows().find((s) => s.name === 'Duel show')!;
    const tpl = variantById('sb26')!.create({});
    tpl.name = 'Board';
    ['Home team', 'Home score', 'Away team', 'Away score'].forEach((title, i) => (tpl.fields[i].title = title));
    shows.addGraphicToShow(show.id, tpl, { graphicId: createGraphic(tpl, { name: 'Board' }).doc!.id });
  });
  const row = page.getByTestId('cue-list').locator('.pd-cue').filter({ has: page.getByText('Board', { exact: true }) });
  await row.getByTestId('cue-menu').click();
  await page.getByTestId('cue-pin').click();
  const card = page.locator('[data-testid="live-block"][data-graphic="Board"]');
  await expect(card.getByTestId('live-card-team')).toHaveCount(2);
  await card.getByTestId('live-block-play').click();
  await expect(card.getByTestId('live-block-out')).toBeEnabled();
  for (const width of [1600, 1366, 1000]) {
    await page.setViewportSize({ width, height: 900 });
    await editingMovesNothing(card, `at ${width}`);
  }
  // An arrangement that takes a team's buttons away moves the card only once it is Done.
  await card.getByTestId('cue-actions-arrange').click();
  const out = await card.getByTestId('live-block-out').boundingBox();
  await card.getByTestId('arrange-hide-pointA').click();
  await expect(card.getByTestId('live-card-team')).toHaveCount(2);
  expect(await card.getByTestId('live-block-out').boundingBox()).toEqual(out);
});

// The widest cards there are: the two sports sets' scoreboards, the hockey one also with two buttons lifted out.
/** Every button and figure of the two scoreboards, looked at in each window width. */
async function readWhole(page: Page, widths: number[]): Promise<void> {
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const card = page.getByTestId('live-block');
  for (const [pack, lifted] of [['home-ground', []], ['home-ice', []], ['home-ice', ['clockStart', 'clockStop']]] as const) {
    const id = await page.evaluate(
      async ({ raw, lifted }) => {
        const packs = await __noacgImport('/src/packs/graphicsPack.ts');
        const shows = await __noacgImport('/src/model/shows.ts');
        const { id } = await packs.installPack(packs.parsePack(raw).pack!);
        const show = shows.loadShows().find((s) => s.id === id)!;
        show.profile = { ...show.profile!, arrange: { 'Score and clock': Object.fromEntries(lifted.map((e) => [e, { pinned: true }])) } };
        shows.upsertShow(show);
        return id;
      },
      { raw: readFileSync(`public/packs/${pack}.noacgpack.json`, 'utf8'), lifted: [...lifted] },
    );
    await settleDurableWrites(page);
    await page.goto(`/app#/production/${id}`);
    await expect(card).toBeVisible();
    await expect(card.getByTestId('cue-actions-pinned')).toHaveCount(lifted.length ? 1 : 0);
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      const faults = () =>
        card.evaluate((el) => {
          const box = el.getBoundingClientRect();
          // On a phone Edit buttons is not drawn.
          const all = [...el.querySelectorAll('button, .pd-card-value')].map((b) => ({ b, r: b.getBoundingClientRect() })).filter((x) => x.r.width > 0);
          if (all.length < 12) return [`only ${all.length} drawn`];
          return all.flatMap(({ b, r }, i) => [
            ...(b.scrollWidth > b.clientWidth + 1 ? [`cut: ${b.textContent}`] : []),
            ...(r.left < box.left || r.right > box.right || r.bottom > box.bottom ? [`outside: ${b.textContent}`] : []),
            ...all.slice(i + 1).filter((o) => r.left < o.r.right - 1 && o.r.left < r.right - 1 && r.top < o.r.bottom - 1 && o.r.top < r.bottom - 1).map((o) => `over: ${b.textContent} / ${o.b.textContent}`),
          ]);
        });
      await expect.poll(faults, { message: `${pack} at ${width}` }).toEqual([]);
      // Edit buttons moves nothing that goes on working beside it. On a phone it is not drawn.
      if (width > 900) await editingMovesNothing(card, `${pack} at ${width}`);
    }
  }
}

test('the live card: in every window its buttons are read whole, inside the card and off each other', async ({ page }) => {
  test.setTimeout(90_000);
  await readWhole(page, [1536, 1366, 1180, 820, 390, 320]);
});

test.describe('on a tablet', () => {
  test.use({ hasTouch: true, isMobile: true });
  // Its plus and minus are a finger wide, in windows as wide as a laptop's.
  test('the live card: its buttons are read whole there too', async ({ page }) => {
    test.setTimeout(90_000);
    await readWhole(page, [1366, 1180, 1024]);
  });
});

// U and N are keys of their own (components/playoutKeys.ts), and until phase 12 of the
// production-page refactor no spec pressed either (its §5.3 inventory). Each does what its button
// does, and only while its button would.
test('U sends the edited values to the cue on air, from the keyboard', async ({ page }) => {
  await catalogProduction(page, 'lt01', 'Hairline');
  const program = page.frameLocator('[data-testid="program-stage"] iframe');
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('verb-update')).toBeEnabled();
  await page.getByTestId('cue-field-f0').fill('Typed live');
  await expect(page.getByTestId('verb-update')).toHaveClass(/pd-unsent/);
  await expect(program.locator('#f0')).not.toHaveText('Typed live');
  await parkFocusOffControls(page);
  await page.keyboard.press('u');
  await expect(program.locator('#f0')).toHaveText('Typed live');
  await expect(page.getByTestId('verb-update')).not.toHaveClass(/pd-unsent/);
  // Off air, U has nothing to update: the edit stays unsent and PROGRAM is left alone.
  await page.getByTestId('verb-out').click();
  await expect(page.getByTestId('verb-update')).toBeDisabled();
  await page.getByTestId('cue-field-f0').fill('Typed off air');
  await parkFocusOffControls(page);
  await page.keyboard.press('u');
  await expect(page.getByTestId('live-cue-chip')).toContainText('nothing on air');
  await expect(program.locator('#f0')).not.toHaveText('Typed off air');
});

test('N moves the live graphic on to its next step, from the keyboard, and stops at the last one', async ({ page }) => {
  await catalogProduction(page, 'qz02', 'House Quiz');
  const chip = page.getByTestId('machine-state-chip');
  await page.getByTestId('verb-take').click();
  await expect(chip).toHaveText('Question');
  await parkFocusOffControls(page);
  await page.keyboard.press('n');
  await expect(chip).toHaveText('Reveal');
  await expect(page.getByTestId('verb-next')).toBeDisabled();
  await expect(page.getByTestId('verb-next-target')).toHaveText('last step');
  // N on the last step sends nothing: the graphic stays where it is.
  await parkFocusOffControls(page);
  await page.keyboard.press('n');
  await expect(chip).toHaveText('Reveal');
});
