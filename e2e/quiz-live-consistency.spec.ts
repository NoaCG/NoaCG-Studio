// covers: src/components/home/{ProductionPage,CueRundown,PlayoutMonitors,ServerCueEditor,RailResizer}.tsx
// covers: src/components/home/CueEditor.tsx
// covers: src/templates/**
//
// THE QUIZ ON AIR across every board: the Reveal's carried key, the two answer models, and
// which road a clock-free graphic's events take. Its sources are the two control lists, the
// imported quiz recipe, the road rule and its clock test, and the two pages that send.
// covers: src/{templates/{types/{answerBoard,quizShow},behaviours/quiz},control/{hostedControl,matchClockWire}}.ts
// covers: src/control/liveCue.ts, src/control/cueItems.ts, src/control/playoutSession.ts, src/control/productionDataSession.ts, src/components/home/useStorePart.ts
// covers: src/components/home/CueActions.tsx, src/control/liveControls.ts
// covers: src/control/airState.ts, src/control/sessionWire.ts
// covers: src/control/graphicVerbs.ts, src/control/verbDispatch.ts, src/control/verbView.ts
// covers: src/control/cueDraft.ts
//
// Every catalog quiz and the imported docs quiz: a key corrected on air lights with Reveal,
// the two answer models stay what they are, and a clock-free event takes the fast road.
// focus

import { test, expect, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { bootstrapGraphic, openProductionWithCurrent } from './_create';
import { dropSvg, intoProduction } from './_svg-import';
import { installDoor } from './_door';

// This file also runs in pages that are not the app (e2e/_door.ts).
test.beforeEach(({ context }) => installDoor(context));

// THE QUIZ ON AIR, THE SAME WAY ON EVERY BOARD (owner production test, 2026-09-22).
//
// Three findings from one evening with the Arcade quiz and the docs example quiz:
//
// 1. A correct answer changed while the graphic was live did not always reach air. Measured on
//    all fifteen catalog quizzes and the imported docs quiz: a key corrected in the cue editor and
//    then revealed lit the OLD key, because Reveal carried nothing and only Update sent the cue's
//    values. Reveal now carries the answer key the way Select carries the pick, declared once per
//    control list (types/answerBoard.ts, types/quizShow.ts), so every board gets it.
// 2. Selecting, locking and revealing felt slower than a normal graphic. Offline the press reaches
//    the monitor in 20-70 ms, like an Update, so the lag was the PUBLISHED road: every machine
//    event took the durable round trip, 350 ms to a second, while a Take rode the fast road at
//    about 90 ms. Only a clock needs the row's server time, so a clock-free graphic's events now
//    ride fast (hostedControl.ts, SLOW_AFTER_EVENT_MS). The rule is pinned below; the road itself
//    can only run against a backend (e2e/configured/playout-both-roads.spec.ts).
// 3. The boards use two answer models, and this spec says which is which, so a board that drifts
//    from its family fails here rather than in front of an audience. Both models stay (two show
//    formats, answerBoard.ts ANSWER_PICK_SECTION), and the pick section's heading names the one
//    this board uses: "Pick, then lock" or "Pick, one press".

const DOCS_QUIZ = fileURLToPath(new URL('../public/docs/examples/quiz.svg', import.meta.url));
const CATALOG = ['qz01', 'qz02', 'qz03', 'qz04', 'qz05', 'qz06', 'qz07', 'qz08', 'qz09', 'qz10', 'qz11', 'qz12', 'qz13', 'qz14', 'qz15'];

/** The ⚡ buttons the production page renders for the selected cue, by event id. */
async function actionEvents(page: Page): Promise<string[]> {
  return page
    .locator('[data-testid^="cue-action-"]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!.replace('cue-action-', '')));
}

/** A catalog quiz's name, its two letter fields, and the key it ships with. */
async function quizMeta(page: Page, id: string) {
  return page.evaluate(async (vid) => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const variant = variantById(vid)!;
    const fields = variant.create({}).fields;
    const byTitle = (title: string) => fields.find((f) => f.title === title)!;
    return {
      name: variant.name,
      correct: byTitle('Correct answer').field,
      selected: byTitle('Selected answer').field,
      key: byTitle('Correct answer').value,
      letters: (byTitle('Selected answer').items ?? []).filter((it) => it.value !== '').length,
    };
  }, id);
}

/** Row index of a letter: A is row 0. */
const row = (letter: string) => letter.charCodeAt(0) - 65;

// The two answer models. The SHOW boards (qz13-qz15, types/quizShow.ts) pick in one press per
// letter and have no lock; every other board, and the imported quiz, picks with a letter in the
// LIVE block's one-press Select answer letters (pinned live controls AC-4), and locks. Arcade is a
// show board, so it matches Sticker and Showtime.
const SHOW_CONTROLS = ['pickA', 'pickB', 'pickC', 'pickD', 'clearPick', 'judge'];
const BOARD_CONTROLS = ['select', 'lock', 'revealChoice', 'judge', 'audience'];
const IMPORTED_CONTROLS = ['select', 'lock', 'revealChoice', 'judge'];

for (const id of CATALOG) {
  test(`${id}: a correct answer changed on air reaches PROGRAM with Reveal, and again with Update`, async ({ page }) => {
    await page.goto('/');
    const meta = await quizMeta(page, id);
    await bootstrapGraphic(page, meta.name);
    await openProductionWithCurrent(page, `Live key ${id}`);
    const program = page.frameLocator('[data-testid="program-stage"] iframe');
    const show = ['qz13', 'qz14', 'qz15'].includes(id);
    expect(await actionEvents(page)).toEqual(show ? SHOW_CONTROLS : BOARD_CONTROLS);
    // The model is named where the operator reads it: the pick section's heading.
    await expect(page.getByTestId('cue-actions').getByRole('group').first()).toHaveAccessibleName(show ? 'Pick, one press' : 'Pick, then lock');

    await page.getByTestId('verb-take').click();
    await expect(page.getByTestId('machine-state-chip')).toHaveText('Question');
    // The contestant picks B, on the board's own model.
    if (show) {
      await page.getByTestId('cue-action-pickB').click();
    } else {
      // One press: the letter IS the Select (pinned live controls AC-4); no second pick group.
      await expect(page.getByTestId('cue-action-select').locator('button')).toHaveCount(meta.letters);
      await page.getByTestId('cue-pick-select-B').click();
      await page.getByTestId('cue-action-lock').click();
    }
    await expect(program.locator('.quiz-option').nth(1)).toHaveClass(/quiz-sel/);

    // The key is corrected in the cue, and NOT sent with Update: the Reveal is what carries it.
    const other = meta.key === 'A' ? 'B' : 'A';
    await page.getByTestId(`cue-field-${meta.correct}-opt-${other}`).click();
    await expect(page.getByTestId('cue-action-judge')).toHaveAttribute('title', /Correct answer/);
    await page.getByTestId('cue-action-judge').click();
    await expect(page.getByTestId('machine-state-chip')).toHaveText(/Reveal/);
    await expect(program.locator('.quiz-option').nth(row(other))).toHaveClass(/quiz-correct/);
    await expect(program.locator('.quiz-option.quiz-correct')).toHaveCount(1);

    // And AFTER the reveal a correction still lands, through Update, on the same verdict.
    await page.getByTestId(`cue-field-${meta.correct}-opt-${meta.key}`).click();
    await page.getByTestId('verb-update').click();
    await expect(program.locator('.quiz-option').nth(row(meta.key))).toHaveClass(/quiz-correct/);
    await expect(program.locator('.quiz-option.quiz-correct')).toHaveCount(1);
  });
}

// 4. A quiz SAVED BEFORE finding 1 was fixed keeps the buttons it was built with: the control list
//    is compiled into the template, and a saved template names no type to compile it again from.
//    The control model re-derives it on every read (control/controlUpgrades.ts), so the old Reveal
//    carries the key on every surface without the graphic being rebuilt or re-saved.

/** Strip the answer key from Reveal in the editor's graphic - the shape every quiz was saved in
 *  before 2026-09-22 - and report the field the key lives in and the buttons read back. */
async function saveAsBeforeTheFix(page: Page) {
  return page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const { parseAnimData, spliceAnimData } = await __noacgImport('/src/blocks/animData.ts');
    const { eventButtons } = await __noacgImport('/src/control/controlModel.ts');
    const template = useTemplateStore.getState().template;
    const data = parseAnimData(template.js)!;
    const controls = data.machine!.controls!;
    const key = controls.find((c) => c.event === 'judge')!.payload![0];
    const old = { ...data, machine: { ...data.machine!, controls: controls.map((c) => (c.event === 'judge' ? { ...c, payload: undefined } : c)) } };
    const js = spliceAnimData(template.js, old)!;
    useTemplateStore.getState().applyTemplate({ ...template, js });
    const saved = parseAnimData(useTemplateStore.getState().template.js)!.machine!.controls!.find((c) => c.event === 'judge')!;
    return { key, savedPayload: saved.payload ?? null, readPayload: eventButtons(js).find((b) => b.event === 'judge')!.payload ?? null };
  });
}

test('a catalog quiz saved before Reveal carried the key still reveals the key in the cue', async ({ page }) => {
  await page.goto('/');
  const meta = await quizMeta(page, 'qz01');
  await bootstrapGraphic(page, meta.name);
  const saved = await saveAsBeforeTheFix(page);
  expect(saved.key).toBe(meta.correct);
  expect(saved.savedPayload).toBeNull(); // the graphic really holds the old shape
  expect(saved.readPayload).toEqual([meta.correct]); // and every surface reads the current one

  await openProductionWithCurrent(page, 'Saved quiz');
  const program = page.frameLocator('[data-testid="program-stage"] iframe');
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('machine-state-chip')).toHaveText('Question');
  await page.getByTestId('cue-pick-select-B').click();
  await page.getByTestId('cue-action-lock').click();
  const other = meta.key === 'A' ? 'B' : 'A';
  await page.getByTestId(`cue-field-${meta.correct}-opt-${other}`).click();
  await expect(page.getByTestId('cue-action-judge')).toHaveAttribute('title', /Correct answer/);
  await page.getByTestId('cue-action-judge').click();
  await expect(page.getByTestId('machine-state-chip')).toHaveText(/Reveal/);
  await expect(program.locator('.quiz-option').nth(row(other))).toHaveClass(/quiz-correct/);
  await expect(program.locator('.quiz-option.quiz-correct')).toHaveCount(1);
});

test('the docs example quiz: a correct answer changed on air reaches PROGRAM with Reveal, and again with Update', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/app');
  await dropSvg(page, DOCS_QUIZ);
  await intoProduction(page, 'Docs quiz', 'Docs quiz night');
  expect(await actionEvents(page)).toEqual(IMPORTED_CONTROLS);
  await expect(page.getByTestId('cue-actions').getByRole('group').first()).toHaveAccessibleName('Pick, then lock');
  const program = page.frameLocator('[data-testid="program-stage"] iframe');
  const look = (name: string) => program.locator(`[data-noacg-role~="${name}"]`);
  // The mapped quiz's letter picker in the cue is the key; the pick is the LIVE block's letters,
  // its field moved under Advanced (pinned live controls AC-4, D8).
  const [correct] = await page
    .locator('[data-testid^="cue-field-"][role="radiogroup"]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!));
  const key = (await page.locator(`[data-testid="${correct}"] [aria-pressed="true"]`).textContent())!.trim();
  const other = key === 'A' ? 'B' : 'A';

  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('machine-state-chip')).toHaveText('Question');
  await page.getByTestId('cue-pick-select-C').click();
  await expect(page.getByTestId('cue-pick-select-C')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('cue-action-lock').click();
  await page.getByTestId(`${correct}-opt-${other}`).click();
  await page.getByTestId('cue-action-judge').click();
  await expect(look(`answer.correct/${other}`)).toHaveClass(/imported-design-on/);
  await expect(look(`answer.correct/${key}`)).not.toHaveClass(/imported-design-on/);

  await page.getByTestId(`${correct}-opt-${key}`).click();
  await page.getByTestId('verb-update').click();
  await expect(look(`answer.correct/${key}`)).toHaveClass(/imported-design-on/);
  await expect(look(`answer.correct/${other}`)).not.toHaveClass(/imported-design-on/);

  // The imported quiz names its key in its behaviour table, and a copy saved before the fix reads
  // back with the key on Reveal too (finding 4).
  const saved = await saveAsBeforeTheFix(page);
  expect(saved.savedPayload).toBeNull();
  expect(saved.readPayload).toEqual([saved.key]);
});

// 5. THE PICK IS ONE PRESS on every answer board (pinned live controls AC-4): a letter under
//    Select answer selects it on PROGRAM and reads active, another letter moves it, and the
//    hidden-choice format survives one disclosure away: a letter typed under Advanced, locked from
//    the question, painted only by Reveal choice.

test('a classic board picks in one press, moves the pick, and keeps the hidden-choice flow under Advanced', async ({ page }) => {
  await page.goto('/');
  const meta = await quizMeta(page, 'qz01');
  await bootstrapGraphic(page, meta.name);
  await openProductionWithCurrent(page, 'One press quiz');
  const program = page.frameLocator('[data-testid="program-stage"] iframe');
  const chip = page.getByTestId('machine-state-chip');
  // PREP keeps the key and the texts; the pick's field is not a box there.
  await expect(page.getByTestId(`cue-field-${meta.correct}-opt-A`)).toBeVisible();
  await expect(page.getByTestId(`cue-field-${meta.selected}-opt-B`)).toHaveCount(0);
  await expect(page.getByTestId('cue-advanced-summary')).toContainText('Selected answer');

  await page.getByTestId('verb-take').click();
  await expect(chip).toHaveText('Question');
  await page.getByTestId('cue-pick-select-B').click();
  await expect(chip).toHaveText('Answer selected');
  await expect(program.locator('.quiz-option').nth(1)).toHaveClass(/quiz-sel/);
  await expect(page.getByTestId('cue-pick-select-B')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('cue-pick-select-C').click();
  await expect(program.locator('.quiz-option').nth(2)).toHaveClass(/quiz-sel/);
  await expect(program.locator('.quiz-option.quiz-sel')).toHaveCount(1);
  await expect(page.getByTestId('cue-pick-select-C')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('cue-pick-select-B')).toHaveAttribute('aria-pressed', 'false');
  // Locked, the letters grey with the machine: no select arrow leaves `locked`.
  await page.getByTestId('cue-action-lock').click();
  await expect(chip).toHaveText('Locked in');
  await expect(page.getByTestId('cue-pick-select-A')).toBeDisabled();
  await page.getByTestId('verb-out').click();
  await expect(page.getByTestId('live-card-state')).toHaveText('Off air');

  // THE HIDDEN CHOICE: typed under Advanced, sealed from the question, shown only on Reveal choice.
  await page.getByTestId('cue-advanced-toggle').click();
  await page.getByTestId(`cue-field-${meta.selected}-opt-D`).click();
  await page.getByTestId('verb-take').click();
  await expect(chip).toHaveText('Question');
  await page.getByTestId('cue-action-lock').click();
  await expect(chip).toHaveText('Locked, choice hidden');
  await expect(program.locator('.quiz-option.quiz-sel')).toHaveCount(0);
  await page.getByTestId('cue-action-revealChoice').click();
  await expect(program.locator('.quiz-option').nth(3)).toHaveClass(/quiz-sel/);
});

test('a catalog board built with Lock off reveals straight from the pick, and can still lock', async ({ page }) => {
  // #783 step 3: the imported quiz's 'Require lock before reveal' option, on a catalog board.
  await page.goto('/');
  const meta = await quizMeta(page, 'qz09');
  await bootstrapGraphic(page, { name: meta.name, typeOptions: { lock: false } });
  await openProductionWithCurrent(page, 'No lock quiz');
  const program = page.frameLocator('[data-testid="program-stage"] iframe');
  const chip = page.getByTestId('machine-state-chip');
  expect(await actionEvents(page)).toEqual(BOARD_CONTROLS);
  await expect(page.getByTestId('cue-actions').getByRole('group').first()).toHaveAccessibleName('Pick, lock optional');

  await page.getByTestId('verb-take').click();
  await expect(chip).toHaveText('Question');
  await page.getByTestId('cue-pick-select-B').click();
  await expect(chip).toHaveText('Answer selected');
  await expect(page.getByTestId('cue-action-lock')).toBeEnabled();
  await page.getByTestId('cue-action-judge').click();
  await expect(chip).toHaveText(/Reveal/);
  await expect(program.locator('.quiz-option').nth(row(meta.key))).toHaveClass(/quiz-correct/);
  await expect(program.locator('.quiz-option.quiz-correct')).toHaveCount(1);
});

test('a clock-free graphic sends its events on the fast road, and a clock keeps the slow one', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
    const { clockSpecFromHtml, eventsNeedServerTime, speakingClocksFromHtml } = await __noacgImport('/src/control/matchClockWire.ts');
    const { sendControlVerb } = await __noacgImport('/src/control/hostedControl.ts');

    // The loose test must cover every graphic the renderer treats as a clock, and no quiz.
    const missed: string[] = [];
    const quizzes: string[] = [];
    let clocks = 0;
    for (const variant of Object.values(CATALOG).flat()) {
      const template = variant.create({});
      const clock = !!clockSpecFromHtml(template.html) || !!speakingClocksFromHtml(template.html);
      if (clock) clocks += 1;
      if (clock && !eventsNeedServerTime(template)) missed.push(variant.id);
      if (variant.category === 'quiz' && eventsNeedServerTime(template)) quizzes.push(variant.id);
    }

    // The sender's rule, read off what it applies to its OWN monitor before the round trip. With
    // no backend the send itself does nothing, so this is the rule alone.
    const here = async (fastEvents: ((graphic: string) => boolean) | undefined, showId: string | null) => {
      const applied: string[] = [];
      const items = [
        { graphic: 'Quiz', msg: { t: 'event' as const, event: 'judge', payload: { f5: 'C' } } },
        { graphic: 'Quiz', msg: { t: 'update' as const, data: { f0: 'Next question' } } },
      ];
      await sendControlVerb({ slug: 'offline', showId, items, fastEvents, applyHere: (fast) => applied.push(...fast.map((i) => i.msg.t)) });
      return applied;
    };
    // AN IMPORTED CLOCK'S TAKE AND RUNNING CORRECTION (#1886): stamped by their row, so they go
    // slow and hold the graphic back; a score Update and a clock-free Take stay fast.
    const stampedRoad = async (items: { graphic: string; msg: { t: 'play' } | { t: 'update'; data: Record<string, string> } | { t: 'stop' } }[], showId: string) => {
      const applied: string[] = [];
      await sendControlVerb({
        slug: 'offline', showId, items, fastEvents: () => true,
        serverInstant: (item) => item.graphic === 'Clock' && (item.msg.t === 'play' || (item.msg.t === 'update' && item.msg.data.f2 === '0:20')),
        applyHere: (fast) => applied.push(...fast.map((i) => `${i.graphic}:${i.msg.t}`)),
      });
      return applied;
    };
    const roads = {
      take: await stampedRoad([{ graphic: 'Clock', msg: { t: 'update', data: { f2: '0:30' } } }, { graphic: 'Clock', msg: { t: 'play' } }, { graphic: 'Clock', msg: { t: 'stop' } }, { graphic: 'Other', msg: { t: 'play' } }], 'show-d'),
      correction: await stampedRoad([{ graphic: 'Clock', msg: { t: 'update', data: { f2: '0:20' } } }, { graphic: 'Clock', msg: { t: 'update', data: { f1: 'AWAY' } } }], 'show-e'),
      resend: await stampedRoad([{ graphic: 'Clock', msg: { t: 'update', data: { f2: '0:30', f1: 'AWAY' } } }, { graphic: 'Clock', msg: { t: 'stop' } }], 'show-f'),
    };
    return {
      roads,
      missed,
      quizzes,
      clocks,
      clockFree: await here(() => true, 'show-a'),
      clock: await here(() => false, 'show-b'),
      unsaid: await here(undefined, 'show-c'),
      unknownShow: await here(() => true, null),
    };
  });
  expect(result.clocks).toBeGreaterThan(3); // the sweep is reaching the clock designs
  expect(result.missed).toEqual([]);
  expect(result.quizzes).toEqual([]);
  // A clock-free event rides with the update behind it, in order.
  expect(result.clockFree).toEqual(['event', 'update']);
  // A clock's event goes slow, and holds its graphic's next command back with it.
  expect(result.clock).toEqual([]);
  // A sender that does not say keeps every event slow, which is what every event did before.
  expect(result.unsaid).toEqual([]);
  // And with no show there is no fast road at all: the event goes slow AND holds the update
  // behind it, so a Take pressed next cannot overtake the row it is still waiting on.
  expect(result.unknownShow).toEqual([]);
  // #1886: the Take of a clock its row stamps goes slow and holds the Out pressed behind it; the
  // update before it and another graphic's Take stay fast.
  expect(result.roads.take).toEqual(['Clock:update', 'Other:play']);
  // A running correction goes slow and holds the score update behind it.
  expect(result.roads.correction).toEqual([]);
  // Every other Update and Out of the same graphic stays fast.
  expect(result.roads.resend).toEqual(['Clock:update', 'Clock:stop']);
});
