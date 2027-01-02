// covers: src/control/keyOwner.ts
// covers: src/components/home/{ProductionPage,PlayoutMonitors,CueRundown}.tsx
// covers: src/components/home/CueEditor.tsx
// covers: src/control/{controlModel,hostedControl}.ts
// covers: src/control/liveCue.ts, src/control/cueItems.ts, src/control/playoutSession.ts, src/control/productionDataSession.ts, src/components/home/useStorePart.ts
// covers: src/components/home/CueActions.tsx
// covers: src/components/home/useRundownAuthoring.ts
// covers: src/control/airState.ts, src/control/sessionWire.ts
// covers: src/control/graphicVerbs.ts, src/control/verbDispatch.ts, src/control/verbView.ts
// covers: src/control/cueDraft.ts
// covers: src/components/home/{PinStrip,LiveControls}.tsx, src/control/pinChips.ts, src/model/profile.ts
// covers: src/components/home/{Dashboard,DashboardArrange,QuickKey,ProductionSetupMenu}.tsx, src/components/home/{useBoardPresses,useBoardDrag,ownClick,useDashboard}.ts, src/components/home/Dashboard.css
// covers: src/components/home/{NewButtonPart,DashboardList,ListKey,VerbKey}.tsx, src/components/home/pickedItems.ts, src/model/{buttonCue,onlyPressed}.ts, src/control/{listButton,mixedRows,mixGate,cueData,boardVerbs}.ts
// covers: src/control/{quickControls,quickButton,quickPress,waitingFigures,buttonPress,takesOut,serverMember,serverCueOut}.ts, src/model/{dashboardEdit,dashboardPages,dashboardView}.ts
//
// It presses Take, Update, Next and Out on the production page, so a change there runs it
// (production-page refactor phase 1, AC-1).

import { test, expect, type Locator, type Page } from '@playwright/test';
import { dropSvg, intoExistingProduction, intoProduction, QUIZ_SVG, SCOREBUG_SVG } from './_svg-import';
import { awaitDurableReady, settleDurableWrites } from './_durable';
import { armStorageFailure, fillStorage, freeStorage } from './_storage';
import { evaluateInPage } from './_evaluate';
import { fakeBridge, seedSettings } from './_fakeBridge';

// THE OPERATOR WALK (docs/GOALS.md NOW item 3: "the playout dashboard has to work flawlessly").
//
// One production holding the two graphics a class quiz is run with - an IMPORTED quiz board and
// an IMPORTED scoreboard - driven from the dashboard through every press the student makes on
// the night: take, the quiz's select, lock and reveal, the score's +1 and -1, a typed update,
// the next question, and out. Then the same production through a reload and a cold boot, which
// is what a laptop that sleeps or a browser that crashes mid-show does.
//
// Every other spec proves one of these presses on its own. What only a WALK finds is the state
// one press leaves for the next one: a lock that survives into the next question, a take on one
// layer that clears the other, a reload that brings the dashboard back with air and screen
// disagreeing. And it fails on ANY console error, because a student reads a red console as
// "it is broken" and so does the owner.

/** Every console error and uncaught exception the page (and its monitor frames) raise. */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

/** Select the rundown row whose label carries `label`. */
async function selectCue(page: Page, label: string | RegExp): Promise<void> {
  await page.getByTestId('select-cue').filter({ hasText: label }).first().click();
}

/** Frames for a person to look at, off by default: `NOACG_SHOTS=<dir>` writes one per beat. */
const SHOTS = process.env.NOACG_SHOTS ?? '';
async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/walk-${name}.png` });
}

/**
 * What one layer of the PROGRAM monitor is actually PAINTING: the computed opacity of the
 * graphic's root (the exit ends by setting it to 0) and its machine's main state. Read inside the
 * layer's own document, because the header and the tally only say what the page believes.
 */
async function programPicture(page: Page, title: string): Promise<{ opacity: string; main: string } | null> {
  const handle = await page.locator(`[data-testid="program-stage"] iframe[title="${title}"]`).elementHandle();
  const frame = await handle?.contentFrame();
  if (!frame) return null;
  return (await frame.evaluate(`(() => {
    const root = document.querySelector(NOACG_ANIM.root);
    const state = window.noacgMachineState ? window.noacgMachineState() : null;
    return { opacity: root ? getComputedStyle(root).opacity : 'no root', main: state && state.groups ? state.groups.main : 'none' };
  })()`)) as { opacity: string; main: string };
}

/** The PROGRAM monitor holds one frame per layer, titled with its graphic's name. */
const quiz = (page: Page) => page.frameLocator('[data-testid="program-stage"] iframe[title="Quiz board"]');
const score = (page: Page) => page.frameLocator('[data-testid="program-stage"] iframe[title="Team score"]');

test('an imported quiz and scoreboard run from one dashboard through every press, a reload and a cold boot', async ({
  page,
  context,
}) => {
  test.setTimeout(180_000);
  const errors = watchErrors(page);

  // ── Build the show: the quiz first, then the scoreboard into the SAME production. ──
  await page.goto('/app');
  await dropSvg(page, QUIZ_SVG);
  await intoProduction(page, 'Quiz board', 'Friday Quiz');
  await settleDurableWrites(page);
  await page.goto('/app');
  await dropSvg(page, SCOREBUG_SVG);
  await intoExistingProduction(page, 'Team score', 'Friday Quiz');
  await settleDurableWrites(page);

  const rundown = page.getByTestId('select-cue');
  await expect(rundown).toHaveCount(2);

  // The two graphics must be on DIFFERENT layers, or taking the score takes the quiz off air.
  const layers = await page.getByTestId('cue-layer').allTextContents();
  expect(new Set(layers).size, `both graphics on ${layers.join(' and ')}`).toBe(2);

  // ── The quiz: key C, take, the contestant picks B, lock, reveal. ──
  await selectCue(page, 'Quiz board');
  await page.getByTestId('cue-field-f5-opt-C').click();
  await page.getByTestId('verb-take').click();
  const chip = page.getByTestId('machine-state-chip');
  await expect(chip).toHaveText('Question');
  // Reveal choice belongs to the hidden-pick road (docs.html #quiz-run), so it is grey here, and
  // its title names the press it waits for in the operator's words, never the machine's event id.
  const revealChoice = page.getByTestId('cue-action-revealChoice');
  await expect(revealChoice).toBeDisabled();
  await expect(revealChoice).toHaveAttribute('title', 'Press Lock it in first. Reveal choice waits for it.');

  await page.getByTestId('cue-pick-select-B').click();
  await expect(quiz(page).locator('[data-noacg-role~="answer.selected/B"]')).toHaveClass(/imported-design-on/);
  await page.getByRole('button', { name: /Lock it in/ }).click();
  await expect(quiz(page).locator('[data-noacg-role~="locked"]')).toHaveClass(/imported-design-on/);
  await page.getByRole('button', { name: /Reveal correct/ }).click();
  await expect(quiz(page).locator('[data-noacg-role~="answer.correct/C"]')).toHaveClass(/imported-design-on/);

  // ── The scoreboard: take it BESIDE the quiz, +1 twice, -1 once, then a typed name. ──
  await selectCue(page, 'Team score');
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('live-cue-chip')).toContainText('Quiz board');
  await expect(page.getByTestId('live-cue-chip')).toContainText('Team score');
  const live = page.getByTestId('live-block');
  await live.getByTestId('live-number-f1-up').click();
  await live.getByTestId('live-number-f1-up').click();
  await live.getByTestId('live-number-f2-down').click();
  await expect(page.getByTestId('cue-field-f1')).toHaveValue('4');
  await expect(page.getByTestId('cue-field-f2')).toHaveValue('0');
  await expect(score(page).locator('#f1')).toHaveText('4');
  await expect(score(page).locator('#f2')).toHaveText('0');
  await page.getByTestId('cue-field-f0').fill('Ilves');
  await expect(page.getByTestId('cue-unsent')).toContainText('not on PROGRAM yet');
  await page.getByTestId('verb-update').click();
  await expect(score(page).locator('#f0')).toHaveText('Ilves');
  // PREVIEW shows the selected cue as a Take would air it, so it follows every figure too.
  const preview = page.frameLocator('[data-testid="production-preview"] iframe[title="Cue preview"]');
  await expect(preview.locator('#f0')).toHaveText('Ilves');
  await expect(preview.locator('#f1')).toHaveText('4');
  await shot(page, '1-both-on-air');
  // The quiz's verdict is still up while the score moved: a take on one layer leaves the other.
  await expect(quiz(page).locator('[data-noacg-role~="answer.correct/C"]')).toHaveClass(/imported-design-on/);

  // ── RELOAD mid-show. ──
  // UNPUBLISHED, nothing ever left this machine (ProductionPage `runVerb`), so a reload has
  // nothing on air to come back to and the honest dashboard says so. What must survive is the
  // show itself: every figure the operator moved and every value they typed. The published
  // half, where air outlives the page, is e2e/configured/playout-resolve-race.spec.ts.
  await page.waitForTimeout(400);
  await settleDurableWrites(page);
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('live-cue-chip')).toContainText('nothing on air');
  // The activity log starts empty too, for the same reason, and says so in plain words rather
  // than looking like the night's presses were lost (Friday rehearsal, 2026-09-21).
  await page.getByTestId('action-log').locator('summary').click();
  await expect(page.getByTestId('action-log-row')).toHaveCount(0);
  await expect(page.getByTestId('action-log-empty')).toHaveText(
    /Not published, so the list starts empty each time the page opens/,
  );
  await shot(page, '2-after-reload');
  await selectCue(page, 'Team score');
  await expect(page.getByTestId('cue-field-f1')).toHaveValue('4');
  await expect(page.getByTestId('cue-field-f2')).toHaveValue('0');
  await expect(page.getByTestId('cue-field-f0')).toHaveValue('Ilves');
  await page.getByTestId('verb-take').click();
  await expect(score(page).locator('#f1')).toHaveText('4');
  await expect(score(page).locator('#f0')).toHaveText('Ilves');
  await selectCue(page, 'Quiz board');
  await expect(page.getByTestId('cue-field-f5-opt-C')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('verb-take').click();
  await expect(chip).toHaveText('Question');
  await page.getByTestId('cue-pick-select-B').click();
  await page.getByRole('button', { name: /Lock it in/ }).click();
  await page.getByRole('button', { name: /Reveal correct/ }).click();
  await expect(chip).toHaveText(/Reveal/);
  // Only Out is left on the quiz's path, so » Next greys and its title says why - it used to
  // stay live, do nothing on air, and still log "Next step".
  await expect(page.getByTestId('verb-next')).toBeDisabled();
  await expect(page.getByTestId('verb-next')).toHaveAttribute('title', /last step/);
  // ✎ Update is data only, so new words typed over a reveal would air under the old verdict.
  // The note names the state Update keeps and points at Re-take.
  await page.getByTestId('cue-field-f0').fill('Which planet is the largest?');
  await expect(page.getByTestId('cue-unsent')).toContainText('Update keeps Reveal up');
  await expect(page.getByTestId('verb-update')).toHaveAttribute('title', 'Sends the values. Stays on Reveal.');

  // ── NEXT QUESTION: a copy of the quiz cue, a new key, taken over the revealed one. ──
  await page.getByTestId('cue-menu').first().click();
  await page.getByRole('menuitem', { name: 'Duplicate' }).click();
  await expect(rundown).toHaveCount(3);
  await page.getByTestId('cue-field-f5-opt-A').click();
  await page.getByTestId('verb-take').click();
  // A fresh question: no verdict, no lock, no pick carried over from the last one.
  await expect(chip).toHaveText('Question');
  await expect(quiz(page).locator('.imported-design-look.imported-design-on')).toHaveCount(0);
  await page.getByTestId('cue-pick-select-D').click();
  await expect(quiz(page).locator('[data-noacg-role~="answer.selected/D"]')).toHaveClass(/imported-design-on/);
  await page.getByRole('button', { name: /Lock it in/ }).click();
  await page.getByRole('button', { name: /Reveal correct/ }).click();
  await expect(quiz(page).locator('[data-noacg-role~="answer.correct/A"]')).toHaveClass(/imported-design-on/);
  await expect(quiz(page).locator('[data-noacg-role~="answer.wrong/D"]')).toHaveClass(/imported-design-on/);
  await shot(page, '3-next-question-revealed');
  // The score never left.
  await expect(score(page).locator('#f1')).toHaveText('4');

  // ── COLD BOOT: the tab is gone, and a new one opens the production from its address. ──
  await page.waitForTimeout(400);
  await settleDurableWrites(page);
  const url = page.url();
  await page.close();
  const cold = await context.newPage();
  const coldErrors = watchErrors(cold);
  await cold.goto(url);
  await expect(cold.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });
  await expect(cold.getByTestId('select-cue')).toHaveCount(3);
  await expect(cold.getByTestId('live-cue-chip')).toContainText('nothing on air');
  await selectCue(cold, 'Team score');
  await expect(cold.getByTestId('cue-field-f1')).toHaveValue('4');
  await cold.getByTestId('verb-take').click();
  await selectCue(cold, /Quiz board copy/);
  await cold.getByTestId('verb-take').click();
  await expect(cold.getByTestId('machine-state-chip')).toHaveText('Question');
  await expect(quiz(cold).locator('.imported-design-look.imported-design-on')).toHaveCount(0);

  // ── OUT, one layer at a time, then nothing is stuck on air. ──
  await selectCue(cold, 'Team score');
  await cold.getByTestId('verb-out').click();
  await expect(cold.getByTestId('live-cue-chip')).not.toContainText('Team score');
  // THE PICTURE LEAVES TOO, not only the header. The demo rehearsal of 2026-09-21 reported the
  // monitor still painting a graphic after Out while the header said nothing was on air, so each
  // Out is read off the monitor's own document: its root faded to nothing and its machine off.
  await expect.poll(() => programPicture(cold, 'Team score')).toEqual({ opacity: '0', main: 'off' });
  await expect.poll(() => programPicture(cold, 'Quiz board')).toEqual({ opacity: '1', main: 'question' });
  await selectCue(cold, /Quiz board copy/);
  await cold.getByTestId('verb-out').click();
  await expect(cold.getByTestId('live-cue-chip')).toContainText('nothing on air');
  await expect.poll(() => programPicture(cold, 'Quiz board')).toEqual({ opacity: '0', main: 'off' });
  await cold.waitForTimeout(1_500);
  await expect(cold.getByTestId('live-cue-chip')).toContainText('nothing on air');
  expect(await programPicture(cold, 'Quiz board')).toEqual({ opacity: '0', main: 'off' });

  expect([...errors, ...coldErrors]).toEqual([]);
});

test('a burst of commands runs in order even while the entrance waits for its fonts', async ({ page }) => {
  // THE LATE RENDERER. A renderer that opens after the operator has taken, selected and locked
  // replays those rows in one burst (src/output/main.ts catch-up). 'play' waits for the fonts
  // and used to let the two events behind it run first, against a machine that was still off,
  // so both were dropped and the board came up on the question with no lock. Configured run
  // 35628443262 found it on the real renderer; this pins the document half offline, with a
  // font that takes two seconds to answer so the wait is certain rather than a race.
  await page.route('**/slow-font.woff2', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    await route.fulfill({ status: 404, body: '' });
  });
  await page.goto('/app');
  await dropSvg(page, QUIZ_SVG);
  await intoProduction(page, 'Quiz board', 'Burst');
  const after = await page.evaluate(async () => {
    const { loadGraphics } = await __noacgImport('/src/model/library.ts');
    const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
    const { postPreviewCmd } = await __noacgImport('/src/preview/previewProtocol.ts');
    const graphic = loadGraphics().find((g) => g.name === 'Quiz board')!;
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:absolute;left:-9999px;width:1920px;height:1080px';
    document.body.appendChild(frame);
    await new Promise((resolve) => {
      frame.onload = resolve;
      frame.srcdoc = composeDocument(graphic.template, { liveControl: true });
    });
    const doc = frame.contentDocument!;
    const slow = new FontFace('Slow', 'url(/slow-font.woff2)');
    doc.fonts.add(slow);
    void slow.load().catch(() => undefined);
    const win = frame.contentWindow!;
    postPreviewCmd(win, { cmd: 'update', data: JSON.stringify({ f5: 'C', f6: 'B' }) });
    postPreviewCmd(win, { cmd: 'play' });
    postPreviewCmd(win, { cmd: 'dispatch', event: 'select', payload: { f6: 'B' } });
    postPreviewCmd(win, { cmd: 'dispatch', event: 'lock' });
    await new Promise((resolve) => setTimeout(resolve, 3_500));
    const state = (win as unknown as { noacgMachineState(): { groups: Record<string, string> } }).noacgMachineState();
    return {
      main: state.groups.main,
      locked: doc.querySelector('[data-noacg-role~="locked"]')?.getAttribute('class') ?? '',
      picked: doc.querySelector('[data-noacg-role~="answer.selected/B"]')?.getAttribute('class') ?? '',
    };
  });
  expect(after.main).toBe('locked');
  expect(after.locked).toContain('imported-design-on');
  expect(after.picked).toContain('imported-design-on');
});

// ── THE PIN STRIP AND A PINNED BLOCK'S OUT (docs/work-specs/show-control-surfaces/spec.md AC-1, AC-3) ──
// The quiz is being prepared, an edit typed and not sent, while the score is aired and cleared from
// its pin: one press each, and the quiz stays selected with the edit intact.

test('a pinned cue airs and clears with one press and the selection and its edit stay; a pinned block\'s Out takes its own graphic off (AC-1, AC-3)', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  await page.goto('/app');
  await dropSvg(page, QUIZ_SVG);
  await intoProduction(page, 'Quiz board', 'Friday Quiz');
  await settleDurableWrites(page);
  await page.goto('/app');
  await dropSvg(page, SCOREBUG_SVG);
  await intoExistingProduction(page, 'Team score', 'Friday Quiz');
  await settleDurableWrites(page);
  await expect(page.getByTestId('select-cue')).toHaveCount(2);

  const strip = page.getByTestId('pin-strip');
  const block = page.locator('[data-testid="live-block"][data-graphic="Team score"]');
  const play = block.getByTestId('live-block-play');
  const out = block.getByTestId('live-block-out');
  const row = (label: string) => page.locator('.pd-cue').filter({ has: page.getByTestId('select-cue').filter({ hasText: label }) });
  const logRows = page.getByTestId('action-log-row');
  // Nothing pinned takes no room (D4).
  await expect(strip).toHaveCount(0);
  await shot(page, 'pins-0-none');

  // Pin the score's cue from its ⋯ menu: its Play stands on its graphic's card, off air, Out greyed, and
  // it is no chip besides.
  await row('Team score').getByTestId('cue-menu').click();
  await page.getByRole('menuitem', { name: 'Pin', exact: true }).click();
  await expect(play).toBeEnabled();
  await expect(out).toBeDisabled();
  await expect(strip).toHaveCount(0);

  // The quiz selected and an edit typed, not sent.
  await selectCue(page, 'Quiz board');
  const question = page.getByTestId('cue-field-f0');
  await question.fill('Which planet is red?');

  // Play on the card: the score is up, written as a cue shortcut writes it, and nothing else moved.
  await play.click();
  await expect(row('Team score')).toHaveClass(/\b(on-air|up-here)\b/);
  await expect(block.getByTestId('live-card-state')).toHaveText('Up, not live');
  await shot(page, 'pins-1-card-live');
  // The cue shortcut's own words: its note, and its activity row.
  await expect(page.getByTestId('production-note')).toContainText('Play now Team score');
  await expect(logRows.filter({ hasText: 'Took “Team score”' })).toHaveCount(1);
  await expect(row('Quiz board')).toHaveClass(/\bselected\b/);
  await expect(question).toHaveValue('Which planet is red?');
  await expect(score(page).locator('#f1')).toBeVisible();

  // Out on the card (AC-3): the score is off, the quiz still selected with its edit.
  await out.click();
  await expect(row('Team score')).not.toHaveClass(/\b(on-air|up-here)\b/);
  await expect(out).toBeDisabled();
  await expect(row('Quiz board')).toHaveClass(/\bselected\b/);
  await expect(question).toHaveValue('Which planet is red?');

  // The pin is the production's: it survives a reload.
  await settleDurableWrites(page);
  await page.reload();
  await expect(play).toBeVisible();

  // Deleting the pinned cue leaves a grey chip that says why, and a press there writes nothing.
  await row('Team score').getByTestId('cue-menu').click();
  await page.getByTestId('delete-cue').click();
  const gone = strip.getByTestId('pin-chip').filter({ hasText: 'This cue was deleted' });
  await expect(gone).toBeVisible();
  const before = await logRows.count();
  await expect(gone.getByTestId('pin-play')).toBeDisabled();
  await gone.click();
  expect(await logRows.count()).toBe(before);
  await gone.getByTestId('pin-unpin').click();
  await expect(strip).toHaveCount(0);
  expect(errors).toEqual([]);
});

// ── PAGES OF BUTTONS (docs/work-specs/dashboard-pages/board-rules.md, AC-1) ──────────────────────
// The same two graphics run from the dashboard: filled from the rundown, pressed by mouse, key and
// screen reader, pages turned under a finger, and arranged. What was sent is read from the activity log.

/** DRAGGING IN ARRANGE (drag-rules.md), on a page of one group of three buttons and a second page. It leaves the
 *  pages as they were. */
async function dragsButtons(page: Page) {
  const undo = page.getByTestId('dashboard-undo');
  const line = page.getByTestId('dashboard-drag-line');
  const ids = () => page.getByTestId('dashboard-group').evaluateAll((groups) => groups.map((g) => [...g.querySelectorAll('[data-board-button]')].map((b) => b.getAttribute('data-board-button'))));
  const middle = async (what: Locator, dx = 0) => { const b = (await what.boundingBox())!; return { x: b.x + b.width / 2 + dx, y: b.y + b.height / 2 }; };
  const go = (to: { x: number; y: number }) => page.mouse.move(to.x, to.y, { steps: 6 });
  const keys = page.getByTestId('dashboard-button');
  const [[a, b, c]] = await ids();
  await page.getByTestId('dashboard-add-group').click();
  await page.getByTestId('arrange-back').click();
  await expect.poll(ids).toEqual([[a, b, c], []]);

  // Along its row, into another group, and back by Undo. The click at the end chooses nothing.
  await go(await middle(keys.nth(2)));
  await page.mouse.down();
  await go(await middle(keys.nth(0), -30));
  await expect(line).toBeVisible();
  await shot(page, 'board-6-drag');
  await page.mouse.up();
  await expect.poll(ids).toEqual([[c, a, b], []]);
  await expect(line).toBeHidden();
  await expect(page.getByTestId('arrange-button')).toHaveCount(0);
  await go(await middle(keys.nth(0)));
  await page.mouse.down();
  await go(await middle(page.getByTestId('dashboard-group').nth(1)));
  await page.mouse.up();
  await expect.poll(ids).toEqual([[a, b], [c]]);
  await undo.click();
  await undo.click();
  await expect.poll(ids).toEqual([[a, b, c], []]);

  // Where it would stay, beside the groups, and after Escape: nothing, not even a step of Undo.
  for (const end of ['stay', 'off', 'escape']) {
    await go(await middle(keys.nth(0)));
    await page.mouse.down();
    await go(end === 'stay' ? await middle(keys.nth(0), 20) : end === 'off' ? { x: 5, y: 5 } : await middle(keys.nth(2), 30));
    await expect(page.getByTestId('dashboard-drag-name')).toBeVisible();
    if (end === 'escape') await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(page.getByTestId('dashboard-drag-name')).toBeHidden();
    await expect(page.getByTestId('arrange-button'), end).toHaveCount(0);
  }
  await expect.poll(ids).toEqual([[a, b, c], []]);

  // A group by its name, then a button to the other page over the arrow, with everything it is.
  await go(await middle(page.getByTestId('dashboard-group-name').nth(1)));
  await page.mouse.down();
  await go(await middle(keys.nth(0), -40));
  await page.mouse.up();
  await expect.poll(ids).toEqual([[], [a, b, c]]);
  await undo.click();
  const looks = await keys.nth(0).getAttribute('class');
  await go(await middle(keys.nth(0)));
  await page.mouse.down();
  await go(await middle(page.getByTestId('dashboard-next')));
  await expect(page.getByTestId('dashboard-page')).toContainText('2 of 2');
  await go(await middle(keys.nth(0), 30));
  await expect(line).toBeVisible();
  await page.mouse.up();
  await expect(keys).toHaveCount(2);
  expect((await ids())[0][1]).toBe(a);
  await expect(keys.nth(1)).toHaveClass(looks!);
  await undo.click();
  await expect(keys).toHaveCount(1);
  await page.getByTestId('dashboard-prev').click();
  await expect.poll(ids).toEqual([[a, b, c], []]);

  // A finger: held, it drags. One that moves at once scrolls, and one held and let go chooses.
  const cdp = await page.context().newCDPSession(page);
  const finger = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: { x: number; y: number }) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] });
  // Over an arrow its button goes with the page that turns, and the finger is still followed.
  await finger('touchStart', await middle(keys.nth(0)));
  await expect(page.getByTestId('dashboard-drag-name')).toBeVisible();
  await finger('touchMove', await middle(page.getByTestId('dashboard-next')));
  await expect(page.getByTestId('dashboard-page')).toContainText('2 of 2');
  await finger('touchMove', await middle(keys.nth(0), 30));
  await expect(line).toBeVisible();
  await finger('touchEnd');
  await expect(keys).toHaveCount(2);
  await undo.click();
  await page.getByTestId('dashboard-prev').click();
  await expect.poll(ids).toEqual([[a, b, c], []]);
  // Last the one that scrolls: a finger put down while the page still glides cannot drag.
  for (const held of [true, false]) {
    const [from, to] = [await middle(keys.nth(0)), await middle(keys.nth(2), 30)];
    await finger('touchStart', from);
    if (held) await expect(page.getByTestId('dashboard-drag-name')).toBeVisible();
    for (let i = 1; i <= 5; i++) await finger('touchMove', { x: from.x + ((to.x - from.x) * i) / 5, y: from.y + ((to.y - from.y) * i) / 5 });
    if (held) await expect(line).toBeVisible();
    await finger('touchEnd');
    await expect.poll(ids).toEqual(held ? [[b, c, a], []] : [[a, b, c], []]);
    if (held) await undo.click();
  }
  await finger('touchStart', await middle(keys.nth(1)));
  await expect(page.getByTestId('dashboard-drag-name')).toBeVisible();
  await finger('touchEnd');
  await expect(page.getByTestId('arrange-button')).toBeVisible();
  // A tap chooses too, and leaves Space to TAKE.
  await page.getByTestId('arrange-back').click();
  await finger('touchStart', await middle(keys.nth(1)));
  await finger('touchEnd');
  await expect(page.getByTestId('arrange-button')).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.activeElement?.matches('[data-board-button]'))).toBe(false);

  // The same without a drag, and Arrange left under one: the up on a board that sends is no press.
  await page.getByTestId('arrange-to-group').click();
  await expect.poll(ids).toEqual([[a, c], [b]]);
  await undo.click();
  await go(await middle(keys.nth(0)));
  await page.mouse.down();
  await go(await middle(keys.nth(0), 20));
  await expect(page.getByTestId('dashboard-drag-name')).toBeVisible();
  await page.getByTestId('dashboard-arrange').evaluate((el: HTMLElement) => el.click());
  await expect(page.getByTestId('dashboard-drag-name')).toBeHidden();
  await page.mouse.up();
  await page.waitForTimeout(800);
  await page.getByTestId('dashboard-arrange').click();
  // The window was left with the mouse down, and its up was never heard: All out goes at the first press.
  const allOut = page.getByTestId('verb-out-all');
  await go(await middle(keys.nth(0)));
  await page.mouse.down();
  await page.evaluate(() => {
    window.dispatchEvent(new FocusEvent('blur'));
    document.querySelector('.pd-header')!.addEventListener('click', (e) => { (window as { heard?: boolean }).heard = true; e.stopPropagation(); }, { once: true, capture: true });
  });
  const out = await middle(allOut);
  await page.evaluate(([x, y]) => {
    const all = document.elementFromPoint(x, y)!;
    for (const type of ['pointerdown', 'pointerup'] as const) all.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, isPrimary: true, clientX: x, clientY: y }));
    all.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  }, [out.x, out.y]);
  expect(await page.evaluate(() => (window as { heard?: boolean }).heard)).toBe(true);
  await page.mouse.up();
  await page.getByTestId('dashboard-group-name').nth(1).click();
  await page.getByTestId('arrange-remove-group').click();
  await expect.poll(ids).toEqual([[a, b, c]]);
}

test('a show runs from pages of buttons: each press sends what its button said, and turning, arranging and opening send nothing (AC-1)', async ({ page, context }) => {
  test.setTimeout(150_000);
  page.setDefaultTimeout(15_000);
  const errors = watchErrors(page);
  await page.goto('/app');
  await dropSvg(page, QUIZ_SVG);
  await intoProduction(page, 'Quiz board', 'Friday Quiz');
  await settleDurableWrites(page);
  await page.goto('/app');
  await dropSvg(page, SCOREBUG_SVG);
  await intoExistingProduction(page, 'Team score', 'Friday Quiz');
  const row = (label: string) => page.locator('.pd-cue').filter({ has: page.getByTestId('select-cue').filter({ hasText: label }) });
  await row('Team score').getByTestId('cue-menu').click();
  await page.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
  await expect(page.getByTestId('select-cue')).toHaveCount(3);
  await settleDurableWrites(page);
  // Nothing but Setup names it until somebody adds it, and the rundown stays the first view (AC-12).
  await expect(page.getByTestId('view-dashboard')).toHaveCount(0);
  const setup = async (press: string) => {
    await page.getByTestId('production-setup').click();
    await expect(page.getByTestId('setup-dashboard')).toHaveText(new RegExp(press));
    await page.getByTestId('setup-dashboard').click();
  };
  await setup('Add a dashboard');
  await expect(page.getByTestId('view-rundown')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('dashboard')).toHaveCount(0);

  const logRows = page.getByTestId('action-log-row');
  const note = page.getByTestId('production-note');
  const button = (label: string) => page.getByTestId('dashboard-button').filter({ has: page.getByText(label, { exact: true }) });
  const pageName = page.getByTestId('dashboard-page');
  const score1 = button('Team score').first();
  const quiz = button('Quiz board');
  /** Long enough after the button turned that the next press is no double click (0.4 s). */
  const settle = () => page.waitForTimeout(800);

  // ── Fill, and a press each way ──
  await page.getByTestId('view-dashboard').click();
  await expect(page.getByTestId('control-area')).toBeHidden();
  await page.getByTestId('dashboard-fill').click();
  await expect(page.getByTestId('dashboard-button')).toHaveCount(3);
  await expect(pageName).toContainText('1 of 1');
  expect(await logRows.count(), 'opening and filling send nothing').toBe(0);
  await shot(page, 'board-1-filled');
  // The tour's card stands over no button: the second half of a double press on its Next would be a Take.
  await page.getByTestId('production-setup').click();
  await page.getByTestId('setup-tour').click();
  const tour = page.getByTestId('first-tour');
  for (let i = 0; i < 8 && (await tour.count()); i++) {
    await expect(tour).toBeVisible();
    const over = await page.evaluate(() => {
      const c = document.querySelector('[data-testid="first-tour"]')!.getBoundingClientRect();
      return [...document.querySelectorAll('[data-testid="dashboard-button"]')].filter((el) => {
        const r = el.getBoundingClientRect();
        return c.left < r.right && c.right > r.left && c.top < r.bottom && c.bottom > r.top;
      }).length;
    });
    expect(over, `step ${await tour.getAttribute('data-step')}`).toBe(0);
    await page.getByTestId('first-tour-next').click();
  }
  await expect(tour).toHaveCount(0);
  // Filling is one step to take back.
  await page.getByTestId('dashboard-arrange').click();
  await page.getByTestId('dashboard-undo').click();
  await expect(page.getByTestId('dashboard-button')).toHaveCount(0);
  await page.getByTestId('dashboard-redo').click();
  await expect(page.getByTestId('dashboard-button')).toHaveCount(3);
  // It filled each graphic's own controls too. They have a walk of their own, and this one is about cues.
  const groups = page.getByTestId('dashboard-group');
  await expect(groups).toHaveCount(3);
  for (const left of [2, 1]) {
    await page.getByTestId('dashboard-group-name').last().click();
    await page.getByTestId('arrange-remove-group').click();
    await expect(groups).toHaveCount(left);
  }
  await page.getByTestId('dashboard-arrange').click();
  await settle();
  await score1.click();
  await expect(score1).toHaveAttribute('data-look', 'up');
  await expect(score1).toContainText('Not live');
  await expect(score(page).locator('#f1')).toBeVisible();
  await expect(logRows.filter({ hasText: 'Took “Team score”' })).toHaveCount(1);
  // Marks what is on PROGRAM, to see that nothing below loads it again.
  await score(page).locator('html').evaluate((html) => html.setAttribute('data-kept', ''));
  // SPACE is TAKE's after a click on a button (case 2): the selected cue goes up, and the score stays.
  await selectCue(page, 'Quiz board');
  await settle();
  await quiz.hover();
  await page.keyboard.press('Space');
  await expect(quiz).toHaveAttribute('data-offer', 'out');
  await expect(score1).toHaveAttribute('data-offer', 'out');
  await settle();
  // A double click is one press (D6): off, and not on again.
  const rowsNow = () => logRows.count();
  await quiz.dblclick();
  await expect(quiz).toHaveAttribute('data-look', 'off');
  await settle();
  await expect(quiz).toHaveAttribute('data-look', 'off');
  await quiz.dblclick();
  await expect(quiz).toHaveAttribute('data-look', 'up');
  await settle();
  await expect(quiz).toHaveAttribute('data-look', 'up');

  // ── Keys and a screen reader ──
  await quiz.focus();
  await page.keyboard.down('Enter');
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(quiz).toHaveAttribute('data-look', 'off');
  await settle();
  await expect(quiz, 'a held key is one press').toHaveAttribute('data-look', 'off');
  await quiz.evaluate((el) => (el as HTMLButtonElement).click());
  await expect(quiz).toHaveAttribute('data-look', 'up');
  await settle();
  // Space on a button reached by the keyboard is that button's, once, and never TAKE's.
  for (const look of ['off', 'up']) {
    const before = await rowsNow();
    await quiz.focus();
    await page.keyboard.press('Space');
    await expect(quiz).toHaveAttribute('data-look', look);
    await settle();
    await expect(quiz).toHaveAttribute('data-look', look);
    expect(await rowsNow(), 'one command, and what the graphic did').toBe(before + 2);
  }

  // Both keys at once are at most one press, and the mouse still works after them.
  for (const [first, second] of [['Enter', 'Space'], ['Space', 'Enter']] as const) {
    const was = await quiz.getAttribute('data-look');
    await quiz.focus();
    await page.keyboard.down(first);
    await page.keyboard.down(second);
    await page.keyboard.up(first);
    await page.keyboard.up(second);
    await expect(quiz).toHaveAttribute('data-look', was === 'up' ? 'off' : 'up');
    await settle();
    await quiz.click();
    await expect(quiz).toHaveAttribute('data-look', was!);
    await settle();
  }

  // ── Pages: turned under a finger, and by the keys ──
  let sent = await rowsNow();
  await page.getByTestId('dashboard-add-page').click();
  await expect(pageName).toContainText('2 of 2');
  await expect(page.getByTestId('arrange-cues')).toBeVisible();
  await page.getByTestId('arrange-add').filter({ hasText: 'Quiz board' }).click();
  await page.getByTestId('dashboard-arrange').click();
  await expect(page.getByTestId('dashboard-button')).toHaveCount(1);
  await expect(quiz).toHaveAttribute('data-look', 'up');
  await page.keyboard.press('PageUp');
  await expect(pageName).toContainText('1 of 2');
  await quiz.hover();
  await page.mouse.down();
  await page.keyboard.press('PageDown');
  await expect(pageName).toContainText('2 of 2');
  await page.keyboard.press('PageUp');
  await expect(pageName).toContainText('1 of 2');
  await page.mouse.up();
  await settle();
  await expect(quiz, 'the page turned under the finger').toHaveAttribute('data-look', 'up');
  // A button taken away under the finger: its up is still heard, so the next press works.
  await quiz.hover();
  await page.mouse.down();
  await page.keyboard.press('PageDown');
  await page.mouse.move(5, 5);
  await page.mouse.up();
  await page.keyboard.press('PageUp');
  // Off the button before it came up: nothing.
  await score1.hover();
  await page.mouse.down();
  await page.mouse.move(5, 5);
  await page.mouse.up();
  await settle();
  expect(await rowsNow(), 'turning pages and lost presses send nothing').toBe(sent);
  await quiz.click();
  await expect(quiz).toHaveAttribute('data-look', 'off');
  sent = await rowsNow();
  // A key of one's own is the button's on a view without the board, which waits behind it.
  const ownKeys = (keys: string | null) => evaluateInPage(page, (raw) => { if (raw) localStorage.setItem('spx-gfx-keys', raw); else localStorage.removeItem('spx-gfx-keys'); window.dispatchEvent(new Event('focus')); }, keys);
  await ownKeys(JSON.stringify({ v: 1, keys: { 'verb:take': ['@NumpadEnter:NumEnter'] } }));
  await evaluateInPage(page, () => { location.hash = `${location.hash}/data`; });
  await page.getByTestId('tab-playout').focus();
  await page.keyboard.press('NumpadEnter');
  await expect(quiz).toBeVisible();
  await ownKeys(null);

  // ── Arrange sends nothing (B5) ──
  await page.getByTestId('dashboard-arrange').click();
  await settle();
  await score1.click();
  await expect(note).toHaveText('Arranging: nothing was sent.');
  await expect(page.getByTestId('arrange-button')).toBeVisible();
  await page.getByTestId('arrange-back').click();
  await expect(page.getByTestId('arrange-button')).toHaveCount(0);
  await score1.focus();
  await page.keyboard.press('Space');
  await expect(page.getByTestId('arrange-button')).toBeVisible();
  await page.getByTestId('arrange-color-teal').click();
  await page.getByRole('button', { name: 'Large' }).click();
  await expect(score1).toHaveClass(/pd-key-L/);
  await shot(page, 'board-2-arrange');
  await page.keyboard.press('Control+z');
  await expect(score1).toHaveClass(/pd-key-N/);
  await page.keyboard.press('Control+y');
  await expect(score1).toHaveClass(/pd-key-L/);
  await dragsButtons(page);
  await page.keyboard.press('Delete');
  await score1.click();
  await page.getByTestId('arrange-remove-button').click();
  await expect(page.getByTestId('dashboard-button')).toHaveCount(2);
  await page.getByTestId('dashboard-undo').click();
  await expect(page.getByTestId('dashboard-button')).toHaveCount(3);
  await expect(page.getByTestId('select-cue'), 'no cue went, by Delete or by Undo').toHaveCount(3);
  // The text of a cue opened from here: the next press on the board still chooses.
  await score1.click();
  await page.getByTestId('arrange-edit-cue').click();
  await expect(page.getByTestId('control-area')).toBeVisible();
  await quiz.click();
  await expect(page.getByTestId('control-area')).toBeHidden();
  await expect(page.getByTestId('arrange-button')).toContainText('Quiz board');
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await page.waitForTimeout(500);
  await expect(page.getByTestId('select-cue'), 'nothing is pasted under Arrange').toHaveCount(3);
  await page.getByTestId('dashboard-group-name').click();
  await page.getByTestId('arrange-group-name').fill('Score');
  await page.getByTestId('arrange-group-name').press('Enter');
  await pageName.click();
  await page.getByTestId('dashboard-page-name').fill('Show');
  // Left by a press on the board, as a hand leaves it.
  await page.getByTestId('dashboard-buttons').click({ position: { x: 400, y: 300 } });
  await expect(page.getByTestId('dashboard-page-name')).toHaveCount(0);
  await expect(pageName).toContainText('Show');
  // A name still being typed when the board goes away is kept (a narrow window has no board).
  await page.getByTestId('dashboard-group-name').click();
  await page.getByTestId('arrange-group-name').fill('Score live');
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 800, height: size.height });
  await expect(page.getByTestId('dashboard')).toHaveCount(0);
  await page.setViewportSize(size);
  await expect(page.getByTestId('dashboard-group')).toHaveAccessibleName('Score live');
  if (await page.getByTestId('dashboard-arrange').getAttribute('aria-pressed') === 'true') await page.getByTestId('dashboard-arrange').click();
  await expect(page.getByTestId('dashboard-group')).toHaveAccessibleName('Score live');
  expect(await rowsNow(), 'arranging sends nothing').toBe(sent);

  // ── Edit cue, the fold, and the graphic on PROGRAM the same one all along (B2) ──
  await page.getByTestId('dashboard-edit-cue').click();
  await expect(page.getByTestId('control-area')).toBeVisible();
  await shot(page, 'board-3-edit-cue');
  await page.getByTestId('dashboard-edit-cue').click();
  // Setup's Look opens in the same place, not behind the board.
  await page.getByTestId('production-setup').click();
  await page.getByTestId('setup-look').click();
  await expect(page.getByTestId('production-look')).toBeVisible();
  await shot(page, 'board-3-look');
  await page.getByTestId('production-look').getByRole('button', { name: 'Close' }).click();
  await page.getByTestId('dashboard-edit-cue').click();
  await expect(page.getByTestId('control-area')).toBeHidden();
  // Opened from Arrange, it leaves Arrange on: a press on a button still sends nothing.
  await page.getByTestId('dashboard-arrange').click();
  await page.getByTestId('production-setup').click();
  await page.getByTestId('setup-look').click();
  await expect(page.getByTestId('production-look')).toBeVisible();
  await quiz.click();
  await expect(page.getByTestId('dashboard-arrange')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('dashboard-arrange').click();
  expect(await rowsNow(), 'choosing a button beside the look sends nothing').toBe(sent);
  await page.getByTestId('dashboard-fold').click();
  await expect(page.getByTestId('select-cue').first()).toBeHidden();
  await shot(page, 'board-3-folded');
  await expect(score(page).locator('html'), 'the graphic was not loaded again').toHaveAttribute('data-kept', '');

  // ── This computer keeps the view and the page; All out clears what is up ──
  await settleDurableWrites(page);
  await page.reload();
  await expect(pageName).toContainText('Show');
  await expect(page.getByTestId('dashboard-button')).toHaveCount(3);
  await expect(page.getByTestId('dashboard-fold')).toHaveText('Show rundown');
  // An unpublished show has nothing up after a reload, and the buttons say so.
  await expect(score1).toHaveAttribute('data-look', 'off');
  await settle();
  await score1.click();
  await expect(score1).toHaveAttribute('data-offer', 'out');
  // Its Out goes while another finger is still down on another button, and that one sends nothing by it.
  await settle();
  await quiz.dispatchEvent('pointerdown', { pointerId: 7, isPrimary: true, button: 0 });
  await score1.click();
  await expect(score1).toHaveAttribute('data-look', 'off');
  await quiz.dispatchEvent('pointercancel', { pointerId: 7 });
  await expect(quiz).toHaveAttribute('data-look', 'off');
  await settle();
  await score1.click();
  await expect(score1).toHaveAttribute('data-offer', 'out');
  await page.getByTestId('verb-out-all').click();
  await expect(score1).toHaveAttribute('data-look', 'off');

  // A key that a cue of the show has for itself plays that cue and turns no page (case 22).
  await page.getByTestId('view-rundown').click();
  await expect(page.getByTestId('dashboard')).toHaveCount(0);
  await row('Quiz board').getByTestId('cue-menu').click();
  await page.getByTestId('cue-shortcut').click();
  await page.keyboard.press('PageDown');
  await expect(row('Quiz board').locator('.pd-cue-hotkey')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByTestId('view-dashboard').click();
  await settle();
  await page.keyboard.press('PageDown');
  await expect(quiz).toHaveAttribute('data-look', 'up');
  await expect(pageName).toContainText('1 of 2');

  // Another window moves the open page, then deletes it (case 8): it stays open, and then the nearest does.
  const other = await context.newPage();
  await other.goto('/app');
  const elsewhere = (what: 'move' | 'delete' | 'newer') => other.evaluate(async (what) => {
    const { editDashboardPages, loadShows } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find((s) => s.name === 'Friday Quiz')!;
    // As a later version may add them: another kind of button, around the button of the cue it also points at.
    const newer = (id: string, target: string) => ({ id, kind: 'score', target }) as never;
    if (what === 'newer') editDashboardPages(show.id, (pages) => pages.map((p) => ({ ...p, groups: p.groups.map((g) => ({ ...g, buttons: g.buttons.flatMap((b) => [newer(`${b.id}-before`, b.target), b, newer(`${b.id}-after`, b.target)]) })) })));
    else editDashboardPages(show.id, (pages) => (what === 'move' ? [...pages].reverse() : pages.filter((p) => p.name !== 'Show')));
    await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
  }, what);
  await elsewhere('move');
  await expect(pageName).toContainText('Show');
  await expect(pageName).toContainText('2 of 2');
  await elsewhere('delete');
  await expect(pageName).toContainText('1 of 1');
  await expect(note).toHaveText('Show was deleted on another screen.');

  // Turned off with a graphic up: nothing is sent, the rundown is back, and added again it has the same pages.
  await expect(quiz).toHaveAttribute('data-look', 'up');
  const buttons = await page.getByTestId('dashboard-button').count();
  sent = await rowsNow();
  await setup('Turn off the dashboard');
  await expect(page.getByTestId('view-dashboard')).toHaveCount(0);
  await expect(page.getByTestId('dashboard')).toHaveCount(0);
  await expect(page.getByTestId('select-cue').first()).toBeVisible();
  await expect(note).toHaveText('✓ Dashboard turned off. Its pages are kept.');
  await setup('Add a dashboard');
  await expect(page.getByTestId('view-rundown')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('view-dashboard').click();
  await expect(page.getByTestId('dashboard-button')).toHaveCount(buttons);
  await expect(quiz).toHaveAttribute('data-look', 'up');
  expect(await rowsNow(), 'turning it off and on sends nothing').toBe(sent);

  // A newer version's button at the same cue sends nothing for it, and takes nothing from the cue's own (an open older tab).
  await elsewhere('newer');
  await expect(page.getByTestId('dashboard-button')).toHaveCount(buttons * 3);
  const newer = page.getByTestId('dashboard-button').filter({ hasText: 'Reload the page to use this button' });
  await expect(newer).toHaveCount(buttons * 2);
  for (const which of [newer.first(), newer.last()]) {
    await which.click();
    await expect(note).toHaveText('Reload the page to use this button.');
  }
  expect(await rowsNow(), 'a newer button sends nothing').toBe(sent);
  await expect(quiz).toHaveAttribute('data-look', 'up');
  await quiz.click();
  await expect(quiz).toHaveAttribute('data-look', 'off');
  expect(errors).toEqual([]);
});

/** Whatever a Small figure says, its box, its halves and the place of the figure are the same, and neither the
 *  figure nor the word is cut (quick-rules.md Q10). Drawn on a copy, in the page's own style. */
async function smallKeepsItsBox(figure: Locator) {
  const seen = await figure.evaluate((el) => {
    const out: { what: string; box: number[]; halves: number[][]; middle: number; cut: string[] }[] = [];
    const copy = el.cloneNode(true) as HTMLElement;
    el.parentElement!.append(copy);
    const says = copy.querySelector('.pd-quick-says')!;
    const at = (r: DOMRect) => [Math.round(r.width), Math.round(r.height)];
    const [name, b] = [says.querySelector('span')!, says.querySelector('b')!];
    name.textContent = 'Harbour-Red Northview Basketball, Points';
    const className = copy.className.replace(/ (said|refused|waits)/g, '');
    says.querySelector('.pd-goes')?.remove();
    // `+`: one that goes to PREVIEW, with nothing waiting. With an arrow it waits (waiting-rules.md S3).
    for (const of of ['–', '7', '12', '12345', '123456', '12345678901', '+7', '+12345678901', '3 → 5', '100 → 101', '1000 → 1001', '123456 → 123457']) {
      const value = of.replace('+', '');
      const [goes, waits] = [of !== value, of.includes('→')];
      for (const [mark, word] of [['', ''], ['', 'Off air'], ['', 'Checking'], ['sending', '…'], ['said', 'Not sent'], ['unknown', 'No answer']]) {
        if (mark) copy.dataset.mark = mark; else delete copy.dataset.mark;
        copy.className = className + (mark === 'said' ? ' said' : '') + (waits ? ' waits' : '');
        says.querySelectorAll('i, .pd-goes').forEach((x) => x.remove());
        if (word) says.append(Object.assign(document.createElement('i'), { textContent: word }));
        if (goes && (!word || mark === 'sending')) says.append(Object.assign(document.createElement('small'), { className: 'pd-goes pvw', textContent: '→ PVW' }));
        b.textContent = mark !== 'unknown' ? value : waits ? value.replace(' →', ' ? →') : `${value} ?`;
        b.className = `${b.textContent.length > 5 ? 'tiny' : b.textContent.length > 3 ? 'small' : ''} ${b.textContent.length > (waits ? 9 : 8) ? 'least' : ''} ${waits && b.textContent.length > 11 ? 'pair' : ''}`;
        const room = says.getBoundingClientRect();
        const drawn = (what: Element) => { const r = document.createRange(); r.selectNodeContents(what); return r.getBoundingClientRect(); };
        const figure = drawn(b);
        const cut = [b, ...says.querySelectorAll('i, .pd-goes')].filter((x) => { const r = drawn(x); return r.left < room.left - 0.5 || r.right > room.right + 0.5 || x.scrollWidth > x.clientWidth + 1; });
        const box = copy.getBoundingClientRect();
        out.push({ what: `${of} ${word}`, box: at(box), halves: [...copy.querySelectorAll('button')].map((x) => at(x.getBoundingClientRect())), middle: Math.round(figure.left + figure.width / 2 - box.left), cut: cut.map((x) => x.textContent!) });
      }
    }
    copy.remove();
    return out;
  });
  for (const { what, ...is } of seen) expect({ what, ...is }).toEqual({ what, box: [192, 44], halves: [[48, 44], [48, 44]], middle: 96, cut: [] });
}
/** The same for a Small button, whose name has two lines until it has a word to say; and what its frame and its
 *  words look like in each state. */
async function smallButtonKeepsItsBox(button: Locator) {
  const seen = await button.evaluate((el) => {
    const copy = el.cloneNode(true) as HTMLElement;
    el.parentElement!.append(copy);
    const says = copy.querySelector('.pd-quick-says')!;
    const look = (state: string, word = '', mark = '') => {
      copy.className = `pd-key pd-quick pd-key-S ${state}`;
      if (mark) copy.dataset.mark = mark; else delete copy.dataset.mark;
      says.innerHTML = '<span>Second penalty Northview Basketball 2:00</span>';
      if (word) says.append(Object.assign(document.createElement('i'), { textContent: word }));
      const box = copy.getBoundingClientRect();
      const css = getComputedStyle(copy);
      // The frame's color fades: read where it ends.
      copy.getAnimations({ subtree: true }).forEach((a) => a.finish());
      const whole = [...says.children].every((x) => x.getBoundingClientRect().bottom <= box.bottom && x.getBoundingClientRect().top >= box.top);
      return { box: [Math.round(box.width), Math.round(box.height)], whole, frame: css.borderTopColor, name: getComputedStyle(says.firstElementChild!).color, word: word && getComputedStyle(says.lastElementChild!).color };
    };
    // An inline style is how a button's own colour is set, so the copy has none for the others.
    copy.removeAttribute('style');
    const out = {
      plain: look('is-button'), off: look('is-button refused', 'Off air'), sending: look('is-button', '…', 'sending'),
      reset: look('is-button refused is-reset'), resetFailed: look('is-button refused is-reset said', 'Not sent', 'said'), resetOn: look('is-button is-on is-reset'),
      onRefused: look('is-button is-on refused'), gone: look('is-gone refused', 'x'), goneFigure: look('is-gone refused was-figure'), figureRefused: look('is-figure refused'),
    };
    copy.remove();
    return out;
  });
  const [bright, dim, brown, none] = ['rgb(242, 244, 248)', 'rgb(163, 173, 189)', 'rgb(168, 104, 60)', 'rgba(0, 0, 0, 0)'];
  for (const [what, is] of Object.entries(seen)) expect([what, is.box, is.whole]).toEqual([what, [/figure/i.test(what) ? 192 : 152, 44], true]);
  expect([seen.plain.frame, seen.plain.name]).toEqual([none, bright]);
  expect([seen.off.name, seen.off.word], 'dim: a press does nothing').toEqual([dim, dim]);
  expect([seen.reset.frame, seen.reset.name]).toEqual([brown, dim]);
  expect([seen.resetFailed.frame, seen.resetFailed.word], 'what a press says is bright').toEqual(['rgb(207, 216, 230)', bright]);
  expect([seen.resetOn.frame, seen.onRefused.name]).toEqual(['rgb(255, 255, 255)', bright]);
  expect(seen.figureRefused.name).toBe(dim);
}

// ── A GRAPHIC'S OWN CONTROLS AS BUTTONS (docs/work-specs/dashboard-pages/quick-rules.md) ──────────────

test('a graphic\'s own controls run from the dashboard: a score counts off air and on, every press of it, and a choice, an action and Next press as on the card', async ({ page, context }) => {
  test.setTimeout(150_000);
  page.setDefaultTimeout(15_000);
  const errors = watchErrors(page);
  await page.goto('/app');
  await dropSvg(page, QUIZ_SVG);
  await intoProduction(page, 'Quiz board', 'Friday Quiz');
  await settleDurableWrites(page);
  await page.goto('/app');
  await dropSvg(page, SCOREBUG_SVG);
  await intoExistingProduction(page, 'Team score', 'Friday Quiz');
  await settleDurableWrites(page);
  await page.getByTestId('production-setup').click();
  await page.getByTestId('setup-dashboard').click();
  await page.getByTestId('view-dashboard').click();
  await page.getByTestId('dashboard-fill').click();

  const rows = page.getByTestId('action-log-row');
  const note = page.getByTestId('production-note');
  const group = (name: string) => page.getByTestId('dashboard-group').and(page.getByLabel(name, { exact: true }));
  const cue = (label: string) => page.getByTestId('dashboard-button').filter({ has: page.getByText(label, { exact: true }) });
  const control = (label: string) => page.getByTestId('dashboard-control').filter({ has: page.getByText(label, { exact: true }) });
  const figures = group('Team score').getByTestId('dashboard-figure');
  const home = figures.first();
  const plus = home.getByTestId('dashboard-plus');
  const minus = home.getByTestId('dashboard-minus');
  const cueText = (field: string) => page.evaluate(async (field) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return loadShows()[0].cues!.find((c) => c.label === 'Team score')!.values[field];
  }, field);

  // ── Off air: the figure that the next Take shows ──
  // Its group says so once for its Small buttons, and the figure is bright, since it counts.
  const word = group('Team score').getByTestId('dashboard-group-word');
  await expect(word).toHaveText('Off air');
  await expect(home).toHaveClass(/pd-key-S/);
  await expect(home).not.toContainText('Off air');
  await expect(home).toHaveAccessibleName(/Off air/);
  await expect(home.locator('.pd-quick-says')).toHaveCSS('color', 'rgb(242, 244, 248)');
  await smallKeepsItsBox(home);
  await smallButtonKeepsItsBox(control('Lock it in'));
  const places = () => page.locator('.pd-key').evaluateAll((keys) => keys.map((k) => { const top = document.querySelector('.pd-key')!.getBoundingClientRect(); const r = k.getBoundingClientRect(); return [r.x, r.y - top.y, r.width, r.height].map(Math.round); }));
  const stoodAt = await places();
  const start = Number(await home.locator('b').textContent());
  await shot(page, 'quick-1-off-air');
  await plus.click();
  await plus.click();
  await minus.click();
  await plus.click();
  await expect(home.locator('b')).toHaveText(String(start + 2));
  expect(await rows.count(), 'counting off air sends nothing').toBe(0);
  expect(await cueText('f1')).toBe(String(start + 2));
  await control('Lock it in').click();
  await expect(note).toContainText('Quiz board');
  expect(await rows.count(), 'an action of a graphic that is off air sends nothing').toBe(0);

  // ── On air: every press counts, also three quick ones ──
  const toTop = () => page.getByTestId('dashboard-buttons').evaluate((el) => { el.scrollTop = 0; });
  await toTop();
  const stood = (await cue('Team score').boundingBox())!.y;
  await cue('Team score').click();
  await expect(score(page).getByText(String(start + 2), { exact: true }).first()).toBeVisible();
  await expect(word).toHaveCount(0);
  expect(await places(), 'no button moves as the word goes').toEqual(stoodAt);
  await plus.click({ clickCount: 3 });
  await expect(home.locator('b')).toHaveText(String(start + 5));
  await expect(score(page).getByText(String(start + 5), { exact: true }).first()).toBeVisible();
  // ── A page that is busy as a press ends hears the browser's click of it late: one press counts once, two count twice ──
  const busy = (type: string, times = 1) => page.evaluate(([type, times]) => {
    let left = times;
    const wait = () => {
      for (const end = performance.now() + 700; performance.now() < end;);
      if ((left -= 1) === 0) window.removeEventListener(type, wait, true);
    };
    window.addEventListener(type, wait, true);
  }, [type, times] as const);
  let reads = start + 5;
  const counts = async (by: number, how: string) => {
    await page.waitForTimeout(300);
    await expect(home.locator('b'), how).toHaveText(String(reads += by));
  };
  await busy('pointerup');
  await plus.click();
  await counts(1, 'the mouse');
  await busy('pointerup', 2);
  await plus.click({ clickCount: 2 });
  await counts(2, 'the mouse, twice');
  const touch = await context.newCDPSession(page);
  await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  const finger = (await plus.boundingBox())!;
  await busy('pointerup');
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: finger.x + finger.width / 2, y: finger.y + finger.height / 2 }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await counts(1, 'a finger');
  await touch.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  for (const key of ['Enter', 'Space']) {
    await plus.focus();
    await busy('keyup');
    await page.keyboard.press(key);
    await counts(1, key);
  }
  // A screen reader or a program makes a click alone, and each is a press.
  await page.waitForTimeout(800);
  await plus.evaluate((el: HTMLElement) => { el.click(); el.click(); });
  await counts(2, 'two clicks alone');
  await page.waitForTimeout(800);
  await busy('pointerup', 8);
  for (let n = 0; n < 8; n++) await minus.click();
  await counts(-8, 'minus');
  // A finger that slides from plus to minus presses neither.
  const [from, to] = [(await plus.boundingBox())!, (await minus.boundingBox())!];
  await page.mouse.move(from.x + 10, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(to.x + 10, to.y + 10);
  await page.mouse.up();
  await expect(home.locator('b')).toHaveText(String(start + 5));

  // ── A choice, and the actions in their order ──
  await cue('Quiz board').click();
  await expect(control('Lock it in')).not.toHaveClass(/refused/);
  await toTop();
  expect((await cue('Team score').boundingBox())!.y, 'what is on air moves no button').toBe(stood);
  await shot(page, 'quick-2-on-air');
  const before = await rows.count();
  await control('Lock it in').click();
  await expect(quiz(page).locator('[data-noacg-role~="locked"]')).toHaveClass(/imported-design-on/);
  await expect.poll(() => rows.count()).toBeGreaterThan(before);

  // ── Arrange: nothing counts, a step of its own, another use, and one step back each ──
  await page.getByTestId('dashboard-arrange').click();
  const tile = group('Team score').getByTestId('dashboard-control').first();
  await tile.click();
  await expect(page.getByTestId('arrange-button')).toBeVisible();
  await shot(page, 'quick-3-arrange');
  await page.getByTestId('arrange-step').fill('3');
  await page.getByTestId('arrange-step').press('Enter');
  await page.getByTestId('arrange-back').click();
  await group('Team score').getByTestId('dashboard-add-buttons').click();
  await page.getByTestId('arrange-quick-part').click();
  await shot(page, 'quick-4-list');
  const count = () => page.getByTestId('dashboard-control').count();
  const had = await count();
  await page.getByTestId('arrange-add-quick').first().click();
  expect(await count()).toBe(had + 1);
  await page.getByTestId('dashboard-undo').click();
  expect(await count()).toBe(had);
  await page.getByTestId('arrange-add-all').last().click();
  expect(await count()).toBeGreaterThan(had + 1);
  await page.getByTestId('dashboard-undo').click();
  await page.getByTestId('dashboard-arrange').click();
  await expect(home.locator('b')).toHaveText(String(start + 5));
  await plus.click();
  await expect(home.locator('b')).toHaveText(String(start + 8));
  await expect(score(page).getByText(String(start + 8), { exact: true }).first()).toBeVisible();

  // ── Taken off, it goes on counting for the next Take ──
  await page.waitForTimeout(800);
  await cue('Team score').click();
  await expect(word).toHaveText('Off air');
  await minus.click();
  await expect(home.locator('b')).toHaveText(String(start + 5));
  await shot(page, 'quick-5-after');

  // ── From the live card, where none of its controls is on a page ──
  await page.getByTestId('dashboard-arrange').click();
  // One of another size says "Off air" itself, beside Small ones that leave it to the group.
  await tile.click();
  await page.getByTestId('arrange-button').getByRole('button', { name: 'Normal' }).click();
  await expect(tile).toContainText('Off air');
  await expect(group('Team score').getByTestId('dashboard-control').nth(1)).not.toContainText('Off air');
  await expect(word).toHaveText('Off air');
  await page.getByTestId('arrange-back').click();
  await group('Team score').getByTestId('dashboard-group-name').click();
  await page.getByTestId('arrange-remove-group').click();
  await expect(home).toHaveCount(0);
  await page.getByTestId('dashboard-arrange').click();
  await page.getByTestId('view-rundown').click();
  await selectCue(page, 'Team score');
  const card = page.locator('[data-testid="live-block"][data-graphic="Team score"]');
  await expect(card.getByTestId('live-to-dashboard')).toBeVisible();
  await shot(page, 'quick-6-card');
  await card.getByTestId('live-to-dashboard').click();
  await expect(note).toHaveText('✓ Team score is on the dashboard, Page 1.');
  await expect(card.getByTestId('live-to-dashboard')).toHaveCount(0);
  await page.getByTestId('view-dashboard').click();
  await expect(home.locator('b')).toHaveText(String(start + 5));

  // ── The open page is deleted on another screen: a tap meant for it counts nothing on the one that stands there instead ──
  const other = await context.newPage();
  await other.goto('/app');
  const elsewhere = (what: 'copy' | 'delete') => evaluateInPage(other, async (what) => {
    const m = await __noacgImport('/src/model/shows.ts');
    m.editDashboardPages(m.loadShows()[0].id, (pages) => (what === 'delete' ? pages.slice(1) : [...pages, { ...pages[0], id: 'two', name: 'Two', groups: pages[0].groups.map((g) => ({ ...g, id: `two-${g.id}`, buttons: g.buttons.map((b) => ({ ...b, id: `two-${b.id}` })) })) }]));
    await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
  }, what);
  await elsewhere('copy');
  await expect(page.getByTestId('dashboard-page')).toContainText('1 of 2');
  await page.evaluate(() => {
    new MutationObserver((_, seen) => {
      const el = document.querySelector('[data-board-button^="two-"][data-testid="dashboard-plus"]');
      if (!el) return;
      seen.disconnect();
      window.setTimeout(() => {
        el.scrollIntoView({ block: 'nearest' });
        const { x, y, width, height } = el.getBoundingClientRect();
        for (const type of ['pointerdown', 'pointerup']) el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, isPrimary: true, button: 0, clientX: x + width / 2, clientY: y + height / 2 }));
      }, 50);
    }).observe(document.body, { childList: true, subtree: true });
  });
  await elsewhere('delete');
  await expect(page.getByTestId('dashboard-page')).toContainText('Two');
  await expect(note).toContainText('just changed on another screen');
  await page.waitForTimeout(900);
  await expect(home.locator('b')).toHaveText(String(start + 5));
  await plus.click();
  await expect(home.locator('b')).toHaveText(String(start + 6));
  expect(errors).toEqual([]);
});

// ── ONE CHOICE FROM A TABLE FOR SEVERAL GRAPHICS (docs/work-specs/dashboard-pages/list-rules.md) ──────

test('an election night: a district chosen from a list changes nothing on air until Update all, which changes every graphic of it at once', async ({ page }) => {
  test.setTimeout(150_000);
  page.setDefaultTimeout(15_000);
  const errors = watchErrors(page);
  await page.goto('/app');
  await evaluateInPage(page, async () => {
    const pack = await __noacgImport('/src/packs/graphicsPack.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const show = (await pack.installPack(pack.parsePack(await (await fetch('/packs/election-night.noacgpack.json')).text()).pack!))!;
    const rows = Array.from({ length: 2500 }, (_, i) => [`District ${i + 1}`, String(20 + (i % 60)), `Ann ${i + 1} | HAR | Blue | ${500 + i}\nBo ${i + 1} | OLD | Red | ${400 + i}`, String(30 + (i % 50)), `Turnout in District ${i + 1}`]);
    shows.importShowDataset(show.id, { header: ['District', 'District counted (%)', 'Candidates: name | party | colour | votes, or a share with % | elected (yes)', 'Turnout (%)', 'Turnout heading'], rows }, { name: 'Districts' });
    const { useRouter } = await __noacgImport('/src/app/router.ts');
    useRouter.getState().navigate({ view: 'production', id: show.id });
  });
  await expect(page.getByTestId('production-page')).toBeVisible();
  await settleDurableWrites(page);
  await page.getByTestId('production-setup').click();
  await page.getByTestId('setup-dashboard').click();
  await page.getByTestId('view-dashboard').click();
  await page.getByTestId('dashboard-fill').click();
  await page.getByTestId('dashboard-arrange').click();
  await page.getByTestId('dashboard-add-buttons').first().click();
  await page.getByTestId('arrange-lists-part').click();
  await expect(page.getByTestId('arrange-add-list'), 'it says what it fills before it is added').toContainText(/District,.*Turnout/);
  await page.getByTestId('arrange-add-list').click();
  await shot(page, 'list-1-arrange');
  await page.getByTestId('dashboard-arrange').click();

  const list = page.getByTestId('dashboard-list');
  const update = list.getByTestId('dashboard-list-update');
  const open = list.getByTestId('dashboard-list-open');
  const panel = page.getByTestId('dashboard-list-rows');
  const find = page.getByTestId('dashboard-list-find');
  const row = (name: string) => page.getByTestId('dashboard-list-row').filter({ has: page.getByText(name, { exact: true }) });
  const log = page.getByTestId('action-log-row');
  const note = page.getByTestId('production-note');
  const cue = (label: string) => page.getByTestId('dashboard-button').filter({ has: page.getByText(label, { exact: true }) });
  const air = (graphic: string, text: string | RegExp) => expect(page.frameLocator(`[data-testid="program-stage"] iframe[title="${graphic}"]`).locator('body')).toContainText(text);
  await list.scrollIntoViewIfNeeded();
  await expect(list).toContainText('Nothing chosen');

  // ── Off air: chosen by the keyboard, nothing is sent, and a Take right after it airs the new row ──
  // A double click is one press. A later press closes the rows, also one without a pointer, and holds no keys.
  await open.dblclick();
  await expect(find).toBeFocused();
  await page.waitForTimeout(600);
  await expect(panel).toBeVisible();
  await open.evaluate((el: HTMLElement) => el.click());
  await expect(panel).toHaveCount(0);
  await expect(page.getByLabel('The box you were in closed')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.activeElement === document.body)).toBe(true);
  await open.click();
  await expect(page.getByTestId('dashboard-list-row')).toHaveCount(200);
  await expect(panel).toContainText('2300 more');
  await expect(find).toBeFocused();
  await page.keyboard.type('Ann 17 ');
  await page.keyboard.press('Enter');
  await expect(list).toContainText('District 17');
  await expect(row('District 17')).toHaveAttribute('aria-pressed', 'true');
  expect(await log.count(), 'neither Space nor a choice sends anything').toBe(0);
  await expect(update).toHaveAttribute('title', 'None of these is on air.');
  await cue('District').click();
  await air('District', 'District 17');
  await cue('Turnout').click();
  await air('Turnout', '46');
  await shot(page, 'list-2-on-air');

  // ── On air: the choice waits, on two graphics, and both change with one press ──
  await find.fill('District 230');
  const before = await log.count();
  await row('District 2301').click();
  await expect(list).toContainText('District 2301');
  await expect(update.locator('b')).toHaveText('2');
  await expect(find).toHaveValue('District 230');
  await air('District', 'District 17');
  expect(await log.count(), 'a choice sends nothing').toBe(before);
  await shot(page, 'list-3-waits');
  await panel.getByTestId('dashboard-list-update').click();
  await air('District', 'District 2301');
  await air('Turnout', '30');
  await expect(update.locator('b')).toHaveText('0');
  await update.click();
  await expect(note).toHaveText(/Nothing waits to be sent/);

  // ── Undo, then another one, and the rundown's own Undo leaves the choice alone ──
  await row('District 2302').click();
  await expect(update.locator('b')).toHaveText('2');
  await page.getByTestId('dashboard-list-undo').click();
  await expect(list).toContainText('District 2301');
  await expect(update.locator('b')).toHaveText('0');
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);

  // ── How long a choice takes to be drawn, with 2,500 rows ──
  await open.click();
  await find.fill('District 24');
  const took: number[] = [];
  for (const name of ['District 2401', 'District 2402', 'District 2403', 'District 2404', 'District 2405']) {
    took.push(await row(name).evaluate((el, name) => new Promise<number>((done) => {
      const from = performance.now();
      const said = document.querySelector('[data-testid="dashboard-list"]')!;
      const look = new MutationObserver(() => { if (said.textContent!.includes(name)) { look.disconnect(); requestAnimationFrame(() => done(performance.now() - from)); } });
      look.observe(said, { subtree: true, childList: true, characterData: true });
      (el as HTMLElement).click();
    }), name));
  }
  console.log(`list choice drawn in ${took.map(Math.round).join(', ')} ms`);

  // ── The choice is the cues’ own, so a reload keeps it ──
  await settleDurableWrites(page);
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
  await expect(list).toContainText('District 2405');

  // ── What was typed here goes with this page's own choice, and no other computer is blamed for it (#5372) ──
  await page.getByTestId('view-rundown').click();
  await page.getByTestId('select-cue').filter({ hasText: 'Turnout' }).first().click();
  const figure = page.locator('input[data-testid^="cue-field-"]').and(page.locator('[value="34"], [value="35"]')).first();
  await figure.fill('12');
  await settleDurableWrites(page);
  await page.getByTestId('view-dashboard').click();
  await expect(list).toContainText('Changed');
  await open.click();
  await find.fill('District 2402');
  await row('District 2402').click();
  await expect(list).not.toContainText('Changed');
  await expect(list).toContainText('District 2402');
  await expect(note.filter({ hasText: 'another computer' })).toHaveCount(0);

  // ── Two graphics of the list that hold two districts: a Take asks once, by every way, and sends once (#5387) ──
  await page.keyboard.press('Escape');
  const asks = page.getByTestId('mix-ask');
  const heading = page.locator('input[data-testid^="cue-field-"]').and(page.locator('[value^="Turnout in District"]')).first();
  const title = async (text: string) => {
    await page.getByTestId('select-cue').filter({ hasText: 'Turnout' }).first().click();
    await heading.fill(text);
    await settleDurableWrites(page);
  };
  const choose = async (name: string) => {
    await open.click();
    await find.fill(name);
    await row(name).click();
    await page.keyboard.press('Escape');
    await expect(list).toContainText(name);
  };
  for (const label of ['District', 'Turnout']) await expect(cue(label)).toHaveAttribute('data-look', 'off');
  await page.getByTestId('view-rundown').click();
  await title('Turnout in District 2401');
  await page.getByTestId('view-dashboard').click();
  let sent = await log.count();
  await cue('Turnout').dblclick();
  await expect(asks).toContainText('District has District 2402, Turnout has District 2401. Take anyway?');
  await shot(page, 'list-4-two-rows');
  expect(await log.count(), 'a double click is no answer').toBe(sent);
  await page.waitForTimeout(800);
  await cue('Turnout').click();
  await air('Turnout', 'Turnout in District 2401');
  await expect(asks).toHaveCount(0);
  await cue('District').click();
  await air('District', 'District 2402');
  await expect(asks, 'a yes is for the whole list').toHaveCount(0);

  // The next district, graphic by graphic: no question. Then apart again, by SPACE, answered in the line.
  // A second click within half a second is a double click, and takes nothing off.
  await page.waitForTimeout(800);
  for (const label of ['Turnout', 'District']) {
    await cue(label).click();
    await expect(cue(label)).toHaveAttribute('data-look', 'off');
  }
  await choose('District 2403');
  // A button that has just turned back to Take takes nothing.
  await page.waitForTimeout(800);
  await cue('District').click();
  await air('District', 'District 2403');
  await page.getByTestId('view-rundown').click();
  await title('Turnout in District 2404');
  sent = await log.count();
  await page.getByTestId('select-cue').filter({ hasText: 'Turnout' }).first().click();
  await page.keyboard.press('Space');
  await expect(asks).toContainText('District has District 2403 on air, Turnout has District 2404. Take anyway?');
  await page.getByTestId('mix-no').click();
  await expect(asks).toHaveCount(0);
  expect(await log.count()).toBe(sent);
  await page.keyboard.press('Space');
  await page.getByTestId('mix-yes').click();
  await air('Turnout', 'Turnout in District 2404');
  // An Update of one of them asks the same, and a figure alone does not.
  await title('Turnout in District 2405');
  await page.getByTestId('verb-update').click();
  await expect(asks).toContainText('Update anyway?');
  await page.getByTestId('mix-yes').click();
  await air('Turnout', 'Turnout in District 2405');
  // It is about the cue it was pressed on: with another one open it is over, and nothing is sent.
  await title('Turnout in District 2406');
  await page.getByTestId('verb-update').click();
  await expect(asks).toBeVisible();
  sent = await log.count();
  await page.getByTestId('select-cue').filter({ hasText: 'District' }).first().click();
  await expect(asks).toHaveCount(0);
  expect(await log.count()).toBe(sent);
  // The cue's own key plays it again while it is up, and asks as a Take does.
  const turnout = page.locator('.pd-cue').filter({ hasText: 'Turnout' }).first();
  await turnout.getByTestId('cue-menu').click();
  await page.getByTestId('cue-shortcut').click();
  await page.keyboard.press('F9');
  await expect(turnout.locator('.pd-cue-hotkey')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('F9');
  await expect(asks).toContainText('Turnout has District 2406. Take anyway?');
  expect(await log.count()).toBe(sent);
  await page.getByTestId('mix-yes').click();
  await air('Turnout', 'Turnout in District 2406');
  await expect(asks).toHaveCount(0);
  // A press that goes to Preview sends nothing, so it asks nothing. The Take of what is there asks.
  await title('Turnout in District 2407');
  await page.getByTestId('view-dashboard').click();
  await page.waitForTimeout(800);
  await cue('Turnout').click();
  await expect(cue('Turnout')).toHaveAttribute('data-look', 'off');
  await page.getByTestId('dashboard-arrange').click();
  await page.getByTestId('dashboard-press-choice').getByRole('button', { name: 'To Preview', exact: true }).click();
  await page.getByTestId('dashboard-arrange').click();
  await page.waitForTimeout(800);
  sent = await log.count();
  await cue('Turnout').click();
  await expect(cue('Turnout').locator('.pvw')).toBeVisible();
  await expect(asks).toHaveCount(0);
  expect(await log.count()).toBe(sent);
  await page.waitForTimeout(800);
  await page.getByTestId('verb-take').click();
  await expect(asks).toContainText('District has District 2403 on air, Turnout has District 2407. Take anyway?');
  expect(await log.count()).toBe(sent);
  await page.getByTestId('mix-yes').click();
  await air('Turnout', 'Turnout in District 2407');
  await expect(asks).toHaveCount(0);
  expect(errors).toEqual([]);
});

// ── BUTTONS FOR CLIPS AND LIGHTS (docs/work-specs/dashboard-pages/clip-rules.md) ──────────────────
// The Bridge is pretended (e2e/_fakeBridge.ts): what is asserted is the button's word against what the
// server plays, and each command that went.

test('clips and lights run from buttons: the wrong clip is stopped while it opens, an owed light goes back, and nothing reads off air that may be on; a whole folder runs from one (clip-rules C2 to C4, folder-rules F3)', async ({ page }) => {
  test.setTimeout(120_000);
  page.setDefaultTimeout(15_000);
  await seedSettings(page);
  const fake = await fakeBridge(page, { features: ['state', 'playback', 'sequence', 'osc'] });
  let answer: () => void = () => {};
  /** The next Take stays unanswered until `answer()`: a clip that opens slowly. */
  const hold = () => { const held = Promise.withResolvers<void>(); fake.gate = (a) => (a.verb === 'take' ? held.promise : undefined); answer = () => { fake.gate = () => {}; held.resolve(); }; };
  const sent = () => fake.actions.map((a) => [a.verb, (a.item as { name?: string } | undefined)?.name].filter(Boolean).join(' '));
  await page.goto('/app');
  await awaitDurableReady(page);
  const id = await evaluateInPage(page, async () => {
    const m = await __noacgImport('/src/model/shows.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const show = m.createShowNamed('Clips and lights');
    for (const name of ['ALPHA', 'BRAVO', 'CHARLIE', 'DELTA']) m.addPlayoutItem(show.id, { adapter: 'casparcg', kind: 'media', channel: 2, name, mediaKind: 'movie', frames: 5000, fps: 25 } as never);
    m.saveOscDestination(show.id, { id: 'desk', name: 'Desk', host: '192.168.1.40', port: 8830 });
    const { cueId } = m.addOscCue(show.id, 'desk');
    m.setCueControl(show.id, cueId!, { v: 1, kind: 'osc', destinationId: 'desk', address: '/red', args: [], out: { address: '/white', args: [] } });
    const cues = m.loadShows().find((x) => x.id === show.id)!.cues!;
    const { folderId } = m.addFolderFromSelection(show.id, cues.slice(2, 4).map((c) => c.id), 'Run');
    m.setFolderMode(show.id, folderId!, 'through');
    // All together: two clips on layers of their own, and a light that waits.
    for (const [name, layer] of [['ECHO', 30], ['FOXTROT', 31]] as const) m.addPlayoutItem(show.id, { adapter: 'casparcg', kind: 'media', channel: 2, layer, name, mediaKind: 'movie', frames: 5000, fps: 25 } as never);
    const { cueId: late } = m.addOscCue(show.id, 'desk');
    m.setCueControl(show.id, late!, { v: 1, kind: 'osc', destinationId: 'desk', address: '/late', args: [] });
    m.updateShowCueChecked(show.id, late!, { label: 'Late light' });
    const made = m.addFolderFromSelection(show.id, m.loadShows().find((x) => x.id === show.id)!.cues!.slice(-3).map((c) => c.id), 'Opening');
    m.setFolderMode(show.id, made.folderId!, 'together');
    m.setCueDelay(show.id, late!, 4000);
    m.setDashboard(show.id, true);
    await commitDurableWrites();
    return show.id;
  });
  const open = `/app#/production/${id}`;
  await page.goto(open);
  await page.getByTestId('view-dashboard').click();
  await page.getByTestId('dashboard-fill').click();
  const button = (label: string) => page.getByTestId('dashboard-button').filter({ has: page.getByText(label, { exact: true }) });
  const settle = () => page.waitForTimeout(800);
  const [alpha, bravo, charlie, lights] = ['ALPHA', 'BRAVO', 'CHARLIE', 'OSC cue'].map(button);
  await expect(page.getByTestId('dashboard-button')).toHaveCount(10);
  await expect(page.getByTestId('dashboard-group-name').or(page.getByText('Run', { exact: true })).first()).toBeVisible();
  await expect(alpha).toHaveAttribute('data-look', 'off');
  await shot(page, 'clips-1-filled');

  // The wrong clip, still opening: its button is its Out at once, and the server never shows it for long.
  await alpha.click();
  await expect(alpha).toHaveAttribute('data-look', 'air');
  await expect(bravo).toHaveAttribute('data-look', 'off');
  hold();
  await bravo.click();
  await expect(bravo).toContainText('Sending');
  await expect(bravo).toHaveAttribute('data-offer', 'out');
  await shot(page, 'clips-2-opening');
  await settle();
  await bravo.click();
  await expect.poll(sent, 'the Out waits behind its Take on the server').toEqual(['take ALPHA', 'take BRAVO', 'out BRAVO']);
  answer();
  await expect(bravo).toHaveAttribute('data-look', 'off');
  await expect(alpha).toHaveAttribute('data-look', 'off');
  expect(fake.runs['2-10']).toBeUndefined();

  // A light: sent once, its way back once.
  await lights.click();
  await expect(lights).toContainText('Out owed');
  await expect(lights).not.toHaveAttribute('data-look', 'air');
  await shot(page, 'clips-3-light-owed');
  await settle();
  await lights.click();
  await expect(lights).toHaveAttribute('data-offer', 'take');
  expect(fake.osc.map((o) => o.address)).toEqual(['/red', '/white']);

  // A clip of a Play through folder taken by its button plays alone. The folder taken is one playback, and the button says so.
  await charlie.click();
  await expect(charlie).toContainText('On air');
  await settle();
  await charlie.click();
  await expect(charlie).toHaveAttribute('data-look', 'off');
  await settle();
  const [run, opening, echo] = ['Run', 'Opening', 'ECHO'].map((name) => button(name));
  await run.click();
  await expect(run).toHaveAttribute('data-look', 'air');
  await expect(charlie).toContainText('Folder on air');
  await expect(charlie).toHaveAccessibleName(/Out takes the folder Run off/);
  await shot(page, 'clips-4-folder');
  await settle();
  await charlie.click();
  await expect(charlie).toHaveAttribute('data-look', 'off');

  await expect(run).toHaveAttribute('data-look', 'off');

  // FOLDERS (folder-rules.md). A part of one is up: its button counts as its row does (case 14), and Out takes it off.
  const openingRow = page.locator('.pd-folder').filter({ hasText: 'Opening' });
  await echo.click();
  await expect(opening).toContainText('1 of 2 on air');
  await expect(openingRow.getByTestId('folder-air')).toHaveText('1 OF 2 ON AIR');
  await shot(page, 'folders-1-part');
  await settle();
  await opening.click();
  await expect(echo).toHaveAttribute('data-look', 'off');
  await expect(opening).toHaveAttribute('data-look', 'off');
  await settle();
  // A double click is one Take. Out in the middle of its delays: the light that waits is never sent.
  let from = fake.actions.length;
  await opening.dblclick();
  await expect(opening).toHaveText(/^OpeningOn air$/);
  await expect(openingRow.getByTestId('folder-air')).toHaveText('ON AIR');
  await settle();
  await opening.click();
  await expect(opening).toHaveAttribute('data-look', 'off');
  expect(sent().slice(from).sort()).toEqual(['out ECHO', 'out FOXTROT', 'take ECHO', 'take FOXTROT']);
  await page.waitForTimeout(4_500);
  expect(fake.osc.map((o) => o.address)).toEqual(['/red', '/white']);
  // The list offers folders too, and says why one that plays one by one is none.
  from = fake.actions.length;
  await evaluateInPage(page, async (show) => {
    const m = await __noacgImport('/src/model/shows.ts');
    m.setFolderMode(show, m.loadShows().find((x) => x.id === show)!.folders!.find((f) => f.name === 'Run')!.id, 'manual');
    await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
  }, id);
  await page.getByTestId('dashboard-arrange').click();
  const listed = page.getByTestId('arrange-add-folder');
  await expect(listed).toHaveCount(2);
  await expect(listed.first()).toContainText('One by one');
  await listed.first().click();
  await expect(page.getByTestId('production-note')).toContainText('Add its cues instead');
  await listed.last().click();
  await expect(opening).toHaveCount(2);
  await shot(page, 'folders-2-list');
  await page.getByTestId('dashboard-undo').click();
  await expect(opening).toHaveCount(1);
  await page.getByTestId('dashboard-arrange').click();
  await run.click();
  await expect(page.getByTestId('production-note')).toContainText('plays one by one now');
  expect(fake.actions.length, 'arranging and a refused press send nothing').toBe(from);

  // A reload while a clip is on: no word of it until the server has said, then its own button is red.
  await alpha.click();
  await expect(alpha).toHaveAttribute('data-look', 'air');
  await settleDurableWrites(page);
  const read = Promise.withResolvers<void>();
  fake.stateGate = () => read.promise;
  const before = fake.actions.length;
  await page.reload();
  await expect(alpha).toContainText('Checking');
  await settle();
  await alpha.click();
  await expect(page.getByTestId('production-note')).toContainText('Still reading what is on air');
  read.resolve();
  await expect(alpha).toHaveAttribute('data-look', 'air');
  expect(fake.actions.length, 'nothing went before it was read').toBe(before);

  // The Bridge stops: nothing is called off air, and it comes back without a press.
  fake.missing = true;
  await expect(alpha).toContainText('On air?');
  await expect(bravo).toContainText('Unknown');
  await shot(page, 'clips-5-no-bridge');
  fake.missing = false;
  await expect(alpha).toHaveAttribute('data-look', 'air', { timeout: 30_000 });
  // Restarted, it remembers no cue: the file is still there, and Out still takes it off.
  fake.restart();
  await expect(alpha).toContainText('On air?');
  await settle();
  await alpha.click();
  await expect(alpha).toHaveAttribute('data-look', 'off');
  expect(fake.runs['2-10']).toBeUndefined();
});

// ── A BUTTON MADE ON THE PAGE (docs/work-specs/dashboard-pages/new-button-rules.md) ──────────────
// Its cue is made with it: marked, in the folder Buttons, and never in what Next or a timed end takes.

test('a light is made as a button on the page, fires, and Undo never takes a cue that is on air', async ({ page }) => {
  test.setTimeout(120_000);
  page.setDefaultTimeout(15_000);
  const errors = watchErrors(page);
  await armStorageFailure(page);
  await seedSettings(page);
  const fake = await fakeBridge(page, { features: ['state', 'playback', 'osc'] });
  await page.goto('/app');
  await awaitDurableReady(page);
  const id = await evaluateInPage(page, async () => {
    const m = await __noacgImport('/src/model/shows.ts');
    const pack = await __noacgImport('/src/packs/graphicsPack.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const show = (await pack.installPack(pack.parsePack(await (await fetch('/packs/election-night.noacgpack.json')).text()).pack!))!;
    m.saveOscDestination(show.id, { id: 'desk', name: 'Desk', host: '192.168.1.40', port: 8830 });
    m.setShowOutputSetup(show.id, { v: 1, destinations: [], caspar: true });
    m.setDashboard(show.id, true);
    await commitDurableWrites();
    return show.id;
  });
  const saved = () => evaluateInPage(page, async (showId) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const show = m.loadShows().find((s) => s.id === showId)!;
    return {
      cues: show.cues!.filter((c) => c.folderId === 'buttons').map((c) => `${c.label}${c.onlyPressed ? '*' : ''}`),
      buttons: (show.dashboardPages ?? []).flatMap((p) => p.groups.flatMap((g) => g.buttons)).length,
      last: show.cues!.at(-1)!.label,
    };
  }, id);
  await page.goto(`/app#/production/${id}`);
  await page.getByTestId('view-dashboard').click();
  const button = (label: string) => page.getByTestId('dashboard-button').filter({ has: page.getByText(label, { exact: true }) });
  const note = page.getByTestId('production-note');

  // ── From an empty dashboard: one press for the page, one for the light, and its form is open ──
  await page.getByTestId('dashboard-start-new').click();
  await expect(page.getByTestId('new-button-list')).toBeVisible();
  await shot(page, 'new-1-offers');
  await page.getByTestId('new-button-osc').click();
  await expect(page.getByTestId('dashboard-edit-cue')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('osc-cue-editor')).toBeVisible();
  await expect.poll(saved).toMatchObject({ cues: ['OSC cue*'], buttons: 1, last: 'OSC cue' });
  await shot(page, 'new-2-form');
  await page.getByTestId('osc-address').fill('/red');
  await page.getByTestId('cue-label').fill('Red wash');
  await expect(button('Red wash')).toBeVisible();

  // ── Undo with the name just typed, and Redo brings it back with it, also after the browser refused each one ──
  await expect.poll(saved).toMatchObject({ cues: ['Red wash*'] });
  await settleDurableWrites(page);
  for (const [step, before, after] of [['undo', ['Red wash*'], []], ['redo', [], ['Red wash*']]] as const) {
    await fillStorage(page);
    await page.getByTestId(`dashboard-${step}`).click();
    await expect(note).toContainText('The dashboard was not saved');
    await expect.poll(saved).toMatchObject({ cues: before, buttons: before.length });
    await freeStorage(page);
    await page.getByTestId(`dashboard-${step}`).click();
    await expect.poll(saved).toMatchObject({ cues: after, buttons: after.length });
  }
  await settleDurableWrites(page);
  await fillStorage(page);
  await page.getByTestId('new-button-osc').click();
  await expect(note).toContainText('The button was not saved');
  await expect.poll(saved).toMatchObject({ cues: ['Red wash*'], buttons: 1 });
  await freeStorage(page);
  await expect(page.getByTestId('rundown-note')).toHaveCount(0);

  // ── A graphic too; on air, its cue stays when the button is taken back ──
  await page.getByTestId('new-button-graphic').filter({ hasText: 'Turnout' }).click();
  await expect.poll(saved).toMatchObject({ cues: ['Red wash*', 'Turnout*'], buttons: 2 });
  await page.getByTestId('dashboard-arrange').click();
  await button('Turnout').click();
  await expect(button('Turnout')).toHaveAttribute('data-offer', 'out');
  await page.getByTestId('dashboard-arrange').click();
  await button('Turnout').click();
  await page.getByTestId('arrange-remove-button').click();
  const left = page.getByTestId('arrange-cue-left');
  await expect(left).toContainText('its cue is still in the rundown');
  await shot(page, 'new-3-left');
  await page.getByTestId('arrange-remove-cue').click();
  // Up on this page only, so it goes without a question, and its graphic with it.
  await expect.poll(saved).toMatchObject({ cues: ['Red wash*'], buttons: 1 });
  await expect(left).toHaveCount(0);

  // ── On air when its making is taken back: the button goes, the cue stays, and it is said ──
  await page.getByTestId('arrange-new-part').click();
  await page.getByTestId('new-button-graphic').filter({ hasText: 'Turnout' }).click();
  await expect(button('Turnout')).toBeVisible();
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('verb-out')).toBeEnabled();
  await page.getByTestId('dashboard-undo').click();
  await expect(note).toContainText('Turnout stays in the rundown: it is on air.');
  expect(await saved()).toMatchObject({ cues: ['Red wash*', 'Turnout*'], buttons: 1 });

  // ── Two clips picked at once: a button each, and one Undo takes both ──
  fake.list = [{ name: 'OPENER', kind: 'movie', frames: 500, fps: 25 }, { name: 'CLOSER', kind: 'movie', frames: 500, fps: 25 }];
  await page.getByTestId('arrange-new-part').click();
  await page.getByTestId('new-button-server').click();
  await page.getByTestId('picker-media').click();
  for (const name of ['OPENER', 'CLOSER']) await page.getByTestId('picker-row').filter({ hasText: name }).getByTestId('picker-select').click();
  await shot(page, 'new-5-clips');
  await page.getByTestId('picker-add-selected').click();
  await expect(page.getByTestId('picker-added')).toBeVisible();
  await expect.poll(async () => (await saved()).buttons).toBe(3);
  await page.getByTestId('picker-done').click();
  await page.getByTestId('dashboard-undo').click();
  await expect.poll(saved).toMatchObject({ cues: ['Red wash*', 'Turnout*'], buttons: 1 });

  // ── The light fires from its button, once; in the rundown it is marked, and the mark can be taken off ──
  await page.getByTestId('dashboard-arrange').click();
  await button('Red wash').click();
  await expect.poll(() => fake.osc.map((o) => o.address)).toEqual(['/red']);
  await page.getByTestId('view-rundown').click();
  const row = page.getByTestId('cue-list').locator('.pd-cue').filter({ hasText: 'Red wash' });
  await expect(row.getByTestId('cue-only-pressed-sign')).toBeVisible();
  await shot(page, 'new-4-rundown');
  await row.getByTestId('cue-menu').click();
  await row.getByTestId('cue-only-pressed').click();
  await expect(row.getByTestId('cue-only-pressed-sign')).toHaveCount(0);
  await expect.poll(async () => (await saved()).cues).toEqual(['Red wash', 'Turnout*']);
  expect(errors).toEqual([]);
});

test('a page where a press goes to Preview: it never sends, Take airs what is there and never takes it off, and the verbs name what they are about (preview-rules P2 to P4, V2 to V6)', async ({ page }) => {
  test.setTimeout(150_000);
  page.setDefaultTimeout(15_000);
  const errors = watchErrors(page);
  await seedSettings(page);
  const fake = await fakeBridge(page, { features: ['state', 'playback', 'sequence', 'osc'] });
  await page.goto('/app');
  await awaitDurableReady(page);
  const id = await evaluateInPage(page, async () => {
    const m = await __noacgImport('/src/model/shows.ts');
    const pack = await __noacgImport('/src/packs/graphicsPack.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const { id: showId } = (await pack.installPack(pack.parsePack(await (await fetch('/packs/election-night.noacgpack.json')).text()).pack!))!;
    m.setShowOutputSetup(showId, { v: 1, destinations: [], caspar: true });
    m.saveOscDestination(showId, { id: 'desk', name: 'Desk', host: '192.168.1.40', port: 8830 });
    const now = () => m.loadShows().find((s) => s.id === showId)!;
    const cue = (label: string) => now().cues!.find((c) => c.label === label)!;
    m.addShowCue(showId, cue('Name').sourceId, { label: 'Second name', values: { ...cue('Name').values } });
    // On the rundown it would go on to the next cue after a moment.
    m.setCueAuto(showId, cue('Second name').id, { after: 1.5, then: 'next' });
    for (const [name, layer] of [['ALPHA', 10], ['ECHO', 30], ['FOXTROT', 31]] as const) m.addPlayoutItem(showId, { adapter: 'casparcg', kind: 'media', channel: 2, layer, name, mediaKind: 'movie', frames: 5000, fps: 25 } as never);
    const { cueId } = m.addOscCue(showId, 'desk');
    m.setCueControl(showId, cueId!, { v: 1, kind: 'osc', destinationId: 'desk', address: '/red', args: [] });
    const { folderId } = m.addFolderFromSelection(showId, [cue('ECHO').id, cue('FOXTROT').id], 'Opening');
    m.setFolderMode(showId, folderId!, 'together');
    m.setDashboard(showId, true);
    const of = (label: string) => ({ id: `b-${label}`, kind: 'cue' as const, target: cue(label).id });
    const verb = (target: string) => ({ id: `v-${target}`, kind: 'verb' as const, target });
    const group = (gid: string, name: string, buttons: object[]) => ({ id: gid, name, size: 'N' as const, buttons });
    const cues = [of('Name'), of('Second name'), of('Turnout'), of('ALPHA'), { ...of('OSC cue'), id: 'b-light' }, { id: 'b-folder', kind: 'folder' as const, target: folderId! }];
    m.editDashboardPages(showId, () => [
      { id: 'first', name: 'Show', press: 'preview', groups: [group('g1', 'Next', cues), group('g2', 'Air', ['take', 'update', 'next', 'out', 'retake', 'all-out'].map(verb))] },
      { id: 'p2', name: 'Quick', groups: [group('g3', 'At once', [{ ...of('Turnout'), id: 'b2-turnout' }, { ...verb('out'), id: 'v2-out' }])] },
      // Each button for itself, and two of one cue that differ.
      { id: 'p3', name: 'Both', groups: [group('g4', 'Both', [{ ...of('Name'), id: 'b3-name', press: 'preview' }, { ...of('Name'), id: 'b3-name-air' }, { ...of('Turnout'), id: 'b3-turnout' }, { ...of('OSC cue'), id: 'b3-light' }])] },
    ] as never);
    await commitDurableWrites();
    return showId;
  });
  await page.goto(`/app#/production/${id}`);
  const spaceFirst = page.getByTestId('space-mode');
  await page.getByTestId('view-dashboard').click();
  const button = (label: string) => page.getByTestId('dashboard-button').filter({ has: page.getByText(label, { exact: true }) });
  const verb = (of: string) => page.locator(`[data-testid="dashboard-verb"][data-verb="${of}"]`);
  const [name, second, turnout, alpha, light, folder] = ['Name', 'Second name', 'Turnout', 'ALPHA', 'OSC cue', 'Opening'].map(button);
  const [take, out] = ['take', 'out'].map(verb);
  const logRows = page.getByTestId('action-log-row');
  const note = page.getByTestId('production-note');
  const pause = () => page.waitForTimeout(600);
  const marks = page.locator('.pd-goes');
  await expect(marks).toHaveText(Array(6).fill('→ PVW'));
  await expect(verb('update')).toHaveClass(/refused/);

  // ── Whatever is pressed, and however often: nothing leaves ──
  await expect(second).toHaveAttribute('data-look', 'off');
  await second.dblclick();
  await second.click();
  await expect(second).toHaveClass(/previewed/);
  await expect(second).toContainText('In preview');
  await expect(take).toHaveText('TakeSecond name');
  for (const [of, says] of [[alpha, 'ALPHA'], [light, 'OSC cue'], [folder, 'Opening']] as const) {
    await of.click();
    await expect(take).toHaveText(`Take${says}`);
    await expect(of).toHaveClass(/previewed/);
  }
  await expect(page.locator('.pd-key.previewed')).toHaveCount(1);
  await shot(page, 'preview-1-folder');
  expect([await logRows.count(), fake.actions.length, fake.osc.length]).toEqual([0, 0, 0]);

  // ── A cue and Take as fast as they can follow: that cue, in both SPACE modes. A second Take takes nothing off ──
  for (const mode of [false, true]) {
    await spaceFirst.setChecked(mode);
    await turnout.click();
    await evaluateInPage(page, () => {
      const tap = (el: Element) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        for (const type of ['pointerdown', 'pointerup']) el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, isPrimary: true, button: 0, clientX: x + width / 2, clientY: y + height / 2 }));
      };
      tap(document.querySelector('[data-board-button="b-Name"]')!);
      tap(document.querySelector('[data-board-button="v-take"]')!);
    });
    await expect(name).toHaveAttribute('data-look', 'up');
    await expect(turnout).toHaveAttribute('data-look', 'off');
    await pause();
    await take.click();
    await expect(note).toContainText('is up already. Press Out');
    await expect(name).toHaveAttribute('data-look', 'up');
    if (!mode) await shot(page, 'preview-2-on-air');
    await out.click();
    await expect(name).toHaveAttribute('data-look', 'off');
    await pause();
  }

  // ── Another cue of the graphic that is up: Take names the new one, Out the one on air. The Take plays it alone ──
  await name.click();
  await take.click();
  await expect(name).toHaveAttribute('data-look', 'up');
  await pause();
  await second.click();
  await expect(name).toHaveAttribute('data-look', 'up');
  await expect(take).toHaveText('TakeSecond name');
  await expect(out).toHaveText('OutName');
  await expect(verb('retake')).toHaveClass(/refused/);
  await shot(page, 'preview-3-next-one');
  await take.click();
  await expect(second).toHaveAttribute('data-look', 'up');
  await expect(name).toHaveAttribute('data-look', 'off');
  await page.waitForTimeout(2_500);
  await expect(second, 'no timed next').toHaveAttribute('data-look', 'up');
  // A press on what is on air selects it, and that is all.
  await second.click();
  await pause();
  await expect(second).toHaveAttribute('data-look', 'up');
  await verb('retake').click();
  await expect(logRows.filter({ hasText: 'Took “Second name”' })).toHaveCount(2);
  await expect(second).toHaveAttribute('data-look', 'up');

  // ── A light waits for Take; a folder with one of its cues up is no Take ──
  await light.click();
  await take.click();
  await expect.poll(() => fake.osc.map((o) => o.address)).toEqual(['/red']);
  await folder.click();
  await pause();
  await take.click();
  await expect(folder).toHaveAttribute('data-look', 'air');
  await pause();
  await take.click();
  await expect(note).toContainText('Opening is up already. Press Out');
  await out.click();
  await expect(folder).toHaveAttribute('data-look', 'off');

  // ── A finger on a cue, and another on Take: nothing is sent ──
  await turnout.click();
  // The folder's Out has its line in the log a moment after its button.
  await pause();
  const rows = await logRows.count();
  await evaluateInPage(page, () => {
    const at = (of: string, type: string, pointerId: number) => {
      const el = document.querySelector(`[data-board-button="${of}"]`)!;
      const { x, y, width, height } = el.getBoundingClientRect();
      el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId, isPrimary: pointerId === 1, button: 0, clientX: x + width / 2, clientY: y + height / 2 }));
    };
    at('b-ALPHA', 'pointerdown', 1);
    at('v-take', 'pointerdown', 2);
    at('v-take', 'pointerup', 2);
    at('b-ALPHA', 'pointerup', 1);
  });
  await expect(note).toContainText('still down');
  await expect(take).toHaveText('TakeALPHA');
  expect(await logRows.count()).toBe(rows);

  // ── The other page goes straight to air, says so, and leaves PREVIEW where it was ──
  await page.getByTestId('dashboard-next').click();
  await expect(marks).toHaveText(['→ AIR']);
  await button('Turnout').click();
  await expect(button('Turnout')).toHaveAttribute('data-look', 'up');
  await page.getByTestId('dashboard-prev').click();
  await expect(take).toHaveText('TakeALPHA');
  await expect(turnout).toHaveAttribute('data-look', 'up');
  await verb('all-out').click();
  await expect(turnout).toHaveAttribute('data-look', 'off');
  await expect(second).toHaveAttribute('data-look', 'off');

  // ── Both kinds on one page (P1), and TAKE beside the monitors with them (P8) ──
  await page.getByTestId('dashboard-next').click();
  await page.getByTestId('dashboard-next').click();
  await expect(marks).toHaveText(['→ PVW', '→ AIR', '→ AIR', '→ AIR']);
  const on = (id: string) => page.locator(`[data-board-button="${id}"]`);
  const barTake = page.getByTestId('verb-take');
  await spaceFirst.setChecked(false);
  await pause();
  await on('b3-name').click();
  await on('b3-turnout').click();
  await expect(on('b3-turnout')).toHaveAttribute('data-look', 'up');
  await expect(on('b3-name'), 'still what TAKE is about').toHaveClass(/previewed/);
  await expect(on('b3-name')).toHaveAttribute('data-look', 'off');
  await shot(page, 'preview-5-both');
  await barTake.click();
  await expect(on('b3-name')).toHaveAttribute('data-look', 'up');
  await expect(on('b3-turnout'), 'the same layer').toHaveAttribute('data-look', 'off');
  await page.waitForTimeout(900);
  const tapAndSpace = (id: string, order: 'after' | 'while down') => evaluateInPage(page, ([id, order]) => {
    const el = document.querySelector(`[data-board-button="${id}"]`)!;
    const { x, y, width, height } = el.getBoundingClientRect();
    const send = (type: string) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, isPrimary: true, button: 0, clientX: x + width / 2, clientY: y + height / 2 }));
    const space = () => { for (const type of ['keydown', 'keyup']) document.body.dispatchEvent(new KeyboardEvent(type, { key: ' ', code: 'Space', bubbles: true, cancelable: true })); };
    send('pointerdown');
    if (order === 'while down') space();
    send('pointerup');
    if (order === 'after') space();
  }, [id, order] as const);
  // It is up already: to PREVIEW and SPACE at once takes nothing off. After a moment TAKE is the toggle it always is.
  await tapAndSpace('b3-name', 'after');
  await expect(note).toContainText('had just been pressed on the dashboard');
  await page.waitForTimeout(900);
  await expect(on('b3-name')).toHaveAttribute('data-look', 'up');
  await barTake.click();
  await expect(on('b3-name')).toHaveAttribute('data-look', 'off');
  // Straight to air, and SPACE of the same cue at once: it goes on, and stays.
  await page.waitForTimeout(900);
  await tapAndSpace('b3-name-air', 'after');
  await expect(on('b3-name')).toHaveAttribute('data-look', 'up');
  await page.waitForTimeout(900);
  await expect(on('b3-name')).toHaveAttribute('data-look', 'up');
  await on('b3-name-air').click();
  await expect(on('b3-name'), 'its own button takes it off').toHaveAttribute('data-look', 'off');
  // Another button pressed in between changes nothing of that, and TAKE itself waits as SPACE does.
  await page.waitForTimeout(900);
  await on('b3-name').click();
  await expect(on('b3-name')).toHaveAttribute('aria-label', 'Name, Preview, in preview');
  await barTake.click();
  await expect(on('b3-name')).toHaveAttribute('data-look', 'up');
  await page.waitForTimeout(900);
  await evaluateInPage(page, () => {
    for (const id of ['b3-name', 'b3-light']) for (const type of ['pointerdown', 'pointerup']) {
      const el = document.querySelector(`[data-board-button="${id}"]`)!;
      const { x, y, width, height } = el.getBoundingClientRect();
      el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, isPrimary: true, button: 0, clientX: x + width / 2, clientY: y + height / 2 }));
    }
    document.querySelector<HTMLElement>('[data-testid="verb-take"]')!.click();
  });
  await page.waitForTimeout(900);
  await expect(on('b3-name')).toHaveAttribute('data-look', 'up');
  await on('b3-name-air').click();
  await expect(on('b3-name')).toHaveAttribute('data-look', 'off');
  // A mouse whose up was never heard holds nothing once it moves without a button.
  await evaluateInPage(page, () => {
    document.querySelector('[data-board-button="b3-name"]')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1 }));
    window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 0 }));
  });
  await page.waitForTimeout(900);
  await barTake.click();
  await expect(on('b3-name')).toHaveAttribute('data-look', 'up');
  await page.waitForTimeout(900);
  await on('b3-name-air').click();
  await expect(on('b3-name')).toHaveAttribute('data-look', 'off');
  // SPACE while a finger is on a button that goes to PREVIEW: nothing airs.
  await page.waitForTimeout(900);
  await tapAndSpace('b3-name', 'while down');
  await expect(note).toContainText('still down');
  await page.waitForTimeout(900);
  await expect(on('b3-name')).toHaveAttribute('data-look', 'off');
  // The checkbox is for the rundown: a button with the focus does what its own mark says, with it on and off.
  for (const mode of [true, false]) {
    await spaceFirst.setChecked(mode);
    await pause();
    await on('b3-name').focus();
    await page.keyboard.press('Space');
    await pause();
    await expect(on('b3-name')).toHaveClass(/previewed/);
    await expect(on('b3-name')).toHaveAttribute('data-look', 'off');
    await on('b3-turnout').focus();
    await page.keyboard.press('Space');
    await expect(on('b3-turnout')).toHaveAttribute('data-look', 'up');
    await expect(on('b3-name')).toHaveClass(/previewed/);
    await pause();
    await page.getByTestId('verb-out-all').click();
    await expect(on('b3-turnout')).toHaveAttribute('data-look', 'off');
    expect(await spaceFirst.isChecked()).toBe(mode);
  }
  await pause();

  // ── Chosen in Arrange, for the page and for a button; each is one step to undo ──
  await page.getByTestId('dashboard-prev').click();
  await page.getByTestId('dashboard-arrange').click();
  const choice = page.getByTestId('dashboard-press-choice');
  const choose = (name: string) => choice.getByRole('button', { name }).click();
  const own = page.getByRole('group', { name: 'A press goes' });
  await choose('To Preview');
  await expect(marks).toHaveText(['→ PVW']);
  await expect(page.getByTestId('dashboard-verb'), 'no Take is added').toHaveCount(1);
  await button('Turnout').click();
  await expect(own.getByRole('button', { pressed: true })).toHaveText('As the page: Preview');
  await own.getByRole('button', { name: 'Straight to air' }).click();
  await expect(marks).toHaveText(['→ AIR']);
  await page.getByTestId('dashboard-undo').click();
  await expect(marks).toHaveText(['→ PVW']);
  await page.getByTestId('dashboard-redo').click();
  await choose('Straight to air');
  await own.getByRole('button', { name: 'To Preview' }).click();
  await shot(page, 'preview-4-arrange');
  await expect(marks).toHaveText(['→ PVW']);
  await verb('out').click();
  await expect(own, 'a verb has no choice').toHaveCount(0);
  await page.getByTestId('arrange-back').click();
  for (const text of ['Take', 'Update']) await page.getByTestId('arrange-add-verb').filter({ hasText: new RegExp(`^${text}`) }).click();
  await page.getByTestId('dashboard-arrange').click();
  await expect(verb('update')).toBeVisible();
  await button('Turnout').click();
  await pause();
  await expect(button('Turnout')).toHaveAttribute('data-look', 'off');
  await take.click();
  await expect(button('Turnout')).toHaveAttribute('data-look', 'up');
  expect(errors).toEqual([]);
});

test('what a Preview first page does when something changes just before Take: the text typed last airs, a cue nobody chose does not, one that asks first is held, and a screen reader\'s click works (preview-rules P6, V2, V5)', async ({ page, context }) => {
  test.setTimeout(150_000);
  page.setDefaultTimeout(15_000);
  const errors = watchErrors(page);
  await seedSettings(page);
  await fakeBridge(page, { features: ['state'] });
  await page.goto('/app');
  await awaitDurableReady(page);
  const id = await evaluateInPage(page, async () => {
    const m = await __noacgImport('/src/model/shows.ts');
    const pack = await __noacgImport('/src/packs/graphicsPack.ts');
    const { id: showId } = (await pack.installPack(pack.parsePack(await (await fetch('/packs/election-night.noacgpack.json')).text()).pack!))!;
    const cue = (label: string) => m.loadShows().find((s) => s.id === showId)!.cues!.find((c) => c.label === label)!;
    m.addShowCue(showId, cue('Turnout').sourceId, { label: 'Stop stream', askFirst: true });
    const { folderId } = m.addFolderFromSelection(showId, [cue('Results strip').id, cue('Headline').id], 'Pair');
    m.setFolderMode(showId, folderId!, 'together');
    m.setDashboard(showId, true);
    const of = (label: string) => ({ id: `b-${label}`, kind: 'cue', target: cue(label).id });
    const verb = (target: string) => ({ id: `v-${target}`, kind: 'verb', target });
    const page = (pid: string, press?: 'preview') => ({ id: pid, name: pid, ...(press && { press }), groups: [{ id: `g-${pid}`, name: '', size: 'N', buttons: ['Name', 'Turnout', 'Seats', 'Stop stream'].map((label) => ({ ...of(label), id: `${pid}-${label}` })).concat(['take', 'out', 'all-out'].map((v) => ({ ...verb(v), id: `${pid}-${v}` })) as never).concat({ id: `${pid}-pair`, kind: 'folder', target: folderId! } as never) }] });
    m.editDashboardPages(showId, () => [page('first', 'preview'), page('straight')] as never);
    await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
    return showId;
  });
  await page.goto(`/app#/production/${id}`);
  await page.getByTestId('view-dashboard').click();
  const [name, turnout, seats, stop, take, out] = ['Name', 'Turnout', 'Seats', 'Stop stream', 'take', 'out'].map((of) => page.locator(`[data-board-button="first-${of}"]`));
  const note = page.getByTestId('production-note');
  const logRows = page.getByTestId('action-log-row');
  const pause = () => page.waitForTimeout(600);
  await expect(name).toHaveAttribute('data-look', 'off');
  await evaluateInPage(page, () => {
    (window as unknown as { __tap: (id: string, types?: string[]) => void }).__tap = (id, types = ['pointerdown', 'pointerup']) => {
      const el = document.querySelector(`[data-board-button="${id}"]`)!;
      el.scrollIntoView({ block: 'nearest' });
      const { x, y, width, height } = el.getBoundingClientRect();
      for (const type of types) el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, isPrimary: true, button: 0, clientX: x + width / 2, clientY: y + height / 2 }));
    };
  });

  // ── Typed, the same cue pressed, and Take, all before the text can be saved ──
  await name.click();
  await page.getByTestId('dashboard-edit-cue').click();
  const box = page.locator('.pd-editor input[type="text"], .pd-editor textarea').first();
  await box.fill('Maja Lind');
  await box.evaluate((el: HTMLInputElement) => {
    const tap = (window as unknown as { __tap: (id: string) => void }).__tap;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, 'Maja Lindqvist');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    tap('first-Name');
    tap('first-take');
  });
  await expect(name).toHaveAttribute('data-look', 'up');
  await expect(page.frameLocator('[data-testid="program-stage"] iframe[title="Name"]').getByText('Maja Lindqvist')).toBeVisible();
  await expect(box).toHaveValue('Maja Lindqvist');
  await page.getByTestId('dashboard-edit-cue').click();
  await out.click();
  await expect(name).toHaveAttribute('data-look', 'off');

  // ── A click with no finger, as a screen reader makes it ──
  await pause();
  await seats.evaluate((el: HTMLElement) => el.click());
  await expect(take).toHaveText('TakeSeats');
  await take.evaluate((el: HTMLElement) => el.click());
  await expect(seats).toHaveAttribute('data-look', 'up');
  await out.click();
  await expect(seats).toHaveAttribute('data-look', 'off');

  // ── A cue that asks first: Preview at once, and its Take is a hold, by finger and by key ──
  await pause();
  await stop.click();
  await expect(take).toHaveText('TakeStop stream');
  await expect(take).toHaveAttribute('aria-label', /^Hold: Take, Stop stream/);
  await take.click();
  await pause();
  await expect(stop).toHaveAttribute('data-look', 'off');
  await take.click({ delay: 1_300 });
  await expect(stop).toHaveAttribute('data-look', 'up');
  await out.click();
  await expect(stop).toHaveAttribute('data-look', 'off');
  await pause();
  await take.focus();
  await page.keyboard.down('Enter');
  await page.waitForTimeout(1_300);
  await page.keyboard.up('Enter');
  await expect(stop).toHaveAttribute('data-look', 'up');
  await out.click();
  await expect(stop).toHaveAttribute('data-look', 'off');
  // Another cue goes to Preview while it is held: neither airs.
  await pause();
  await take.hover();
  await page.mouse.down();
  await page.waitForTimeout(400);
  await evaluateInPage(page, () => (window as unknown as { __tap: (id: string) => void }).__tap('first-Turnout'));
  await page.waitForTimeout(1_200);
  await page.mouse.up();
  await expect(turnout).toHaveClass(/previewed/);
  await expect(stop).toHaveAttribute('data-look', 'off');
  await expect(turnout).toHaveAttribute('data-look', 'off');

  // ── Another window takes the cue in Preview out of the show, and Take is pressed as the next one is drawn ──
  const other = await context.newPage();
  await other.goto('/app');
  const elsewhere = (what: 'cue' | 'press' | 'page' | 'folder') => other.evaluate(async ({ id, what }) => {
    const m = await __noacgImport('/src/model/shows.ts');
    if (what === 'cue') m.removeShowCue(id, m.loadShows().find((s) => s.id === id)!.cues!.find((c) => c.label === 'Turnout')!.id);
    else if (what === 'folder') m.moveCueIntoFolder(id, m.loadShows().find((s) => s.id === id)!.cues!.find((c) => c.label === 'Results')!.id, m.loadShows().find((s) => s.id === id)!.folders![0].id);
    else m.editDashboardPages(id, (pages) => (what === 'page' ? pages.filter((p) => p.id !== 'first') : pages.map((p) => ({ ...p, press: p.press ? undefined : 'preview' }))) as never);
    await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
  }, { id, what });
  /** Taps `button` 50 ms after the board is drawn without `text` where it was. */
  const tapWhenGone = (selector: string, text: string, button: string) => evaluateInPage(page, ({ selector, text, button }) => {
    new MutationObserver((_, seen) => {
      if (document.querySelector(selector)?.textContent?.includes(text)) return;
      seen.disconnect();
      window.setTimeout(() => (window as unknown as { __tap: (id: string) => void }).__tap(button), 50);
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  }, { selector, text, button });
  await page.getByTestId('space-mode').setChecked(false);
  await turnout.click();
  await expect(take).toHaveText('TakeTurnout');
  let rows = await logRows.count();
  await tapWhenGone('[data-board-button="first-take"]', 'Turnout', 'first-take');
  await elsewhere('cue');
  await expect(note).toContainText('by itself, so that press did nothing');
  expect(await logRows.count()).toBe(rows);

  // ── A folder in Preview gets another cue while Take is held: what would air is not what was pressed ──
  const pair = page.locator('[data-board-button="first-pair"]');
  await pair.click();
  await expect(take).toHaveText('TakePair');
  await take.hover();
  await page.mouse.down();
  await elsewhere('folder');
  await pause();
  await page.mouse.up();
  await expect(note).toContainText('Pair changed while you pressed');
  await pause();
  await expect(pair).toHaveAttribute('data-look', 'off');
  await take.click();
  await expect(pair).toHaveAttribute('data-look', 'up');
  await out.click();
  await expect(pair).toHaveAttribute('data-look', 'off');
  await pause();
  rows = await logRows.count();

  // ── The choice changes under a finger: nothing is sent, on either kind of page ──
  await evaluateInPage(page, () => (window as unknown as { __tap: (id: string, types: string[]) => void }).__tap('first-Seats', ['pointerdown']));
  await elsewhere('press');
  const mark = page.locator('[data-board-button="first-Seats"] .pd-goes');
  await expect(mark).toHaveText('→ AIR');
  await evaluateInPage(page, () => (window as unknown as { __tap: (id: string, types: string[]) => void }).__tap('first-Seats', ['pointerup']));
  await pause();
  await expect(seats).toHaveAttribute('data-look', 'off');
  await elsewhere('press');
  await expect(mark).toHaveText('→ PVW');
  // What was on PREVIEW before is still there: the Take for Seats airs nothing of it, and SPACE after that does.
  await pause();
  await take.click();
  await expect(note).toContainText('did not go to Preview, so this one did nothing');
  await page.waitForTimeout(900);
  await expect(pair).toHaveAttribute('data-look', 'off');
  expect(await logRows.count()).toBe(rows);
  await take.click();
  await expect(pair).toHaveAttribute('data-look', 'up');
  // An Out with a second finger, while the first is still on another button.
  await evaluateInPage(page, () => (window as unknown as { __tap: (id: string, types: string[]) => void }).__tap('first-Seats', ['pointerdown']));
  await out.click();
  await expect(pair).toHaveAttribute('data-look', 'off');
  await evaluateInPage(page, () => (window as unknown as { __tap: (id: string, types: string[]) => void }).__tap('first-Seats', ['pointerup']));
  await pause();
  rows = await logRows.count();
  // The same for the TAKE beside the monitors and SPACE.
  await pair.click();
  await evaluateInPage(page, () => (window as unknown as { __tap: (id: string, types: string[]) => void }).__tap('first-Seats', ['pointerdown']));
  await elsewhere('press');
  await expect(mark).toHaveText('→ AIR');
  await elsewhere('press');
  await expect(mark).toHaveText('→ PVW');
  await pause();
  for (const press of [() => page.getByTestId('verb-take').click(), () => page.keyboard.press('Space')]) {
    await press();
    await expect(note).toContainText('did not go to Preview, so this one did nothing');
  }
  await pause();
  expect(await logRows.count()).toBe(rows);
  await evaluateInPage(page, () => (window as unknown as { __tap: (id: string, types: string[]) => void }).__tap('first-Seats', ['pointerup']));
  // And where SPACE previews first, with the cursor of the rundown on another cue than PREVIEW has.
  await page.getByTestId('space-mode').check();
  await pair.click();
  await page.getByTestId('view-rundown').click();
  await page.getByTestId('cue-list').locator('.pd-cue').filter({ hasText: 'Turnout' }).first().getByTestId('select-cue').click();
  await page.getByTestId('view-dashboard').click();
  await expect(take).toContainText('Pair');
  await evaluateInPage(page, () => (window as unknown as { __tap: (id: string, types: string[]) => void }).__tap('first-Seats', ['pointerdown']));
  await elsewhere('press');
  await expect(mark).toHaveText('→ AIR');
  await elsewhere('press');
  await expect(mark).toHaveText('→ PVW');
  await pause();
  await page.getByTestId('verb-take').click();
  await expect(note).toContainText('did not go to Preview, so this one did nothing');
  await expect(take).toContainText('Pair');
  await evaluateInPage(page, () => (window as unknown as { __tap: (id: string, types: string[]) => void }).__tap('first-Seats', ['pointerup']));
  await page.getByTestId('space-mode').uncheck();

  // ── The open page is deleted, and the one that takes its place goes straight to air ──
  await tapWhenGone('[data-testid="dashboard-page"]', 'first', 'straight-Seats');
  await elsewhere('page');
  await expect(page.getByTestId('dashboard-page')).toContainText('straight');
  await expect(note).toContainText('just changed on another screen');
  await page.waitForTimeout(1_000);
  const there = page.locator('[data-board-button="straight-Seats"]');
  await expect(there).toHaveAttribute('data-look', 'off');
  expect(await logRows.count()).toBe(rows);
  await there.click();
  await expect(there).toHaveAttribute('data-look', 'up');
  await page.locator('[data-board-button="straight-all-out"]').click();
  await expect(there).toHaveAttribute('data-look', 'off');
  expect(errors).toEqual([]);
});

test('a score that goes to Preview: plus and minus send nothing, the button shows what waits, Take leaves it on air and one Update sends it (waiting-rules S2 to S7)', async ({ page }) => {
  test.setTimeout(150_000);
  page.setDefaultTimeout(15_000);
  const errors = watchErrors(page);
  await page.goto('/app');
  await dropSvg(page, SCOREBUG_SVG);
  await intoProduction(page, 'Team score', 'Final');
  await settleDurableWrites(page);
  await page.getByTestId('production-setup').click();
  await page.getByTestId('setup-dashboard').click();
  await page.getByTestId('view-dashboard').click();
  await page.getByTestId('dashboard-fill').click();
  /** Where the first figure's minus and plus go, as another computer would change it. */
  const goes = (counts: 'preview' | undefined) => evaluateInPage(page, async (counts) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const show = m.loadShows()[0];
    m.editDashboardPages(show.id, (pages) => pages.map((p) => {
      const first = p.groups.flatMap((g) => g.buttons).find((b) => b.control?.startsWith('step:'))!;
      const groups = p.groups.map((g) => ({ ...g, buttons: g.buttons.map((b) => (b.id === first.id ? { ...b, counts } : b)) }));
      if (!groups.some((g) => g.id === 'air')) groups.push({ id: 'air', name: 'Air', size: 'N', buttons: ['take', 'update', 'out'].map((target) => ({ id: `v-${target}`, kind: 'verb', target })) } as never);
      return { ...p, groups };
    }) as never);
    await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
  }, counts);
  await goes('preview');
  await page.reload();

  const rows = page.getByTestId('action-log-row');
  const note = page.getByTestId('production-note');
  const verb = (of: string) => page.locator(`[data-testid="dashboard-verb"][data-verb="${of}"]`);
  const cue = page.getByTestId('dashboard-button').filter({ has: page.getByText('Team score', { exact: true }) });
  const [home, away] = [0, 1].map((n) => page.getByTestId('dashboard-figure').nth(n));
  const figure = (of: Locator) => of.locator('.pd-quick-says > b');
  const [plus, minus] = ['plus', 'minus'].map((half) => home.getByTestId(`dashboard-${half}`));
  const onProgram = (figure: number) => expect(score(page).getByText(String(figure), { exact: true }).first()).toBeVisible();
  const pause = () => page.waitForTimeout(800);
  await expect(home).toContainText('→ PVW');
  await expect(away).not.toContainText('→');

  // ── Off air it counts in the cue and puts that cue on PREVIEW ──
  const start = Number(await figure(home).textContent());
  await plus.click();
  await expect(figure(home)).toHaveText(String(start + 1));
  await expect(verb('take')).toHaveText('TakeTeam score');
  expect(await rows.count()).toBe(0);
  await verb('take').click();
  await expect(cue).toHaveAttribute('data-look', 'up');
  await onProgram(start + 1);
  let air = start + 1;

  // ── On air: nothing is sent, and the button says what waits ──
  const sent = await rows.count();
  await plus.click({ clickCount: 3 });
  await minus.click();
  await expect(figure(home)).toHaveText(`${air} → ${air + 2}`);
  await expect(home).toHaveClass(/waits/);
  // Small: the frame says it now, and the mark gives its place to the name (quick-rules.md Q10).
  await expect(home).toHaveClass(/pd-key-S/);
  await expect(home).not.toContainText('PVW');
  await page.mouse.move(0, 0);
  await expect(home).toHaveCSS('outline-color', 'rgb(246, 166, 35)');
  await expect(home).toHaveCSS('outline-width', '3px');
  await pause();
  expect(await rows.count(), 'nothing was sent').toBe(sent);
  await onProgram(air);
  await expect(page.frameLocator('[data-testid="production-preview"] iframe').getByText(String(air + 2), { exact: true }).first()).toBeVisible();
  await shot(page, 'waits-1');

  // ── Take, SPACE and the button's own Take do not take the score off ──
  await verb('take').click();
  await expect(note).toContainText(`Press Update to send ${air + 2}, or Out to take it off.`);
  await page.locator('body').press('Space');
  await pause();
  await expect(cue).toHaveAttribute('data-look', 'up');
  expect(await rows.count()).toBe(sent);

  // ── The same for a figure that another computer counted ──
  await minus.click();
  await minus.click();
  await expect(figure(home)).toHaveText(String(air));
  await evaluateInPage(page, async (to) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const show = m.loadShows()[0];
    const field = show.dashboardPages!.flatMap((p) => p.groups).flatMap((g) => g.buttons).find((b) => b.control?.startsWith('step:'))!.control!.slice('step:'.length);
    const cue = show.cues.find((c) => c.label === 'Team score')!;
    m.updateShowCue(show.id, cue.id, { values: { [field]: to } });
    await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
  }, String(air + 3));
  await expect(figure(home)).toHaveText(`${air} → ${air + 3}`);
  await verb('take').click();
  await expect(note).toContainText(`Press Update to send ${air + 3}, or Out to take it off.`);
  await pause();
  await expect(cue).toHaveAttribute('data-look', 'up');
  await minus.click();
  await expect(figure(home)).toHaveText(`${air} → ${air + 2}`);

  // ── The other figure goes straight to air and leaves this one waiting ──
  const other = Number(await figure(away).textContent());
  await away.getByTestId('dashboard-plus').click();
  await expect(figure(away)).toHaveText(String(other + 1));
  await expect(figure(home)).toHaveText(`${air} → ${air + 2}`);
  await onProgram(air);

  // ── Update sends the sum; a point and Update again at once are no double click ──
  await pause();
  await verb('update').click();
  await plus.click();
  await verb('update').click();
  air += 3;
  await expect(figure(home)).toHaveText(String(air));
  await onProgram(air);
  await expect(home).not.toHaveClass(/waits/);

  // ── A point and a minus leave nothing waiting ──
  await plus.click();
  await minus.click();
  await expect(figure(home)).toHaveText(String(air));
  await plus.click();
  await expect(figure(home)).toHaveText(`${air} → ${air + 1}`);

  // ── The choice changed under the finger: that press counts nowhere ──
  const at = (await plus.boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  await goes(undefined);
  await expect(home).not.toHaveClass(/waits/);
  await page.mouse.up();
  await pause();
  await onProgram(air);
  await goes('preview');
  await expect(figure(home)).toHaveText(`${air} → ${air + 1}`);
  await pause();

  // ── Out works as always, and the next Take has the point ──
  await verb('out').click();
  await expect(cue).toHaveAttribute('data-look', 'off');
  await expect(figure(home)).toHaveText(String(air + 1));
  await pause();
  // The press whose choice changed never got to PREVIEW, so the first Take asks (preview-rules V5).
  await verb('take').click();
  await expect(note).toContainText('did not go to Preview');
  await pause();
  await verb('take').click();
  await onProgram(air + 1);
  expect(errors).toEqual([]);
});
