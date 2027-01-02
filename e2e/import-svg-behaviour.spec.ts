// covers: src/control/**, src/templates/**, src/components/wizard/import/**, src/assets/**
// covers: src/export/showExport.ts, src/components/{editorFoundation/EditorFoundation,wizard/steps/FinishStep}.tsx, src/components/ExportWindow.tsx
// covers: src/components/wizard/**, !src/components/wizard/import/**
//
// The two walks that drive a CasparCG package's own operator page live with the imported
// boards they drive, so an export change has to schedule them from here - they are the only
// gate on that package's panel, and it was missing from that package entirely until
// 2026-09-04 with nothing red to say so.
// covers: src/export/{common.ts,selfContained.ts,targets/casparcg.ts}
//
// The behaviour binding table and the recipes it is compiled from (docs/SVG_BEHAVIOUR_PLAN.md):
// every imported-artwork behaviour, the rehearsal, and the machine-graph spec that reads the
// same machine.
// covers: src/blocks/behaviourData.ts, src/templates/behaviours/**
// covers: src/templates/importedDesign/{behaviour,behaviourRuntime,artworkFields}.ts
//
// The motion picker matches no directory rule, so every surface that MOUNTS it names it here;
// this spec walks one of them.
// covers: src/components/MotionPresetPicker.tsx
//
// The cue editor's TOO LONG warning (docs/SVG_IMPORT_PLAN.md §3) is drawn by home/CueOverflowNote
// and only an IMPORTED graphic reports one, so this spec is the only thing that would catch it going
// quiet. A FOCUS run drops it, so a change to that warning is verified by the full affected plan.
// covers: src/components/{home,save}/**
//
// The EXPORTER CORPUS (e2e/fixtures/svg-corpus/README.md): artwork and expectation sidecars,
// not application code, so they verify the spec that walks them and nothing else. Adding a
// fixture is how a new real-world export shape enters the road, and it has to run something.
// TWO SPECS, not one. The corpus spec sweeps every file; import-svg-behaviour ALSO walks three
// of them by name - the vote band since 2026-08-30, the four-team scoreboard since 2026-09-04
// and the question timer since 2026-09-05 - because a behaviour needs artwork carrying real
// exporter idioms and none of the three is offered as a shipped sample. That second load was
// invisible to this plan until the scoreboard arrived: editing the vote band would have re-run
// the sweep and not the walk that drives it.
// covers: e2e/fixtures/svg-corpus/**
//
// The SHOW corpus (e2e/fixtures/svg-shows/README.md): the game-show and late-night graphics the
// behaviour spec walks through the wizard and the operator's controls.
// covers: e2e/fixtures/svg-shows/**
//
// THE PRACTICE LIBRARY (docs/svg-samples/) is documentation by location and a FIXTURE SET by use:
// `e2e/_svg-import.ts` loads scorebug.svg and quiz-board.svg out of it, and import-svg.spec.ts
// loads illustrator-export.svg. The blanket `^docs/` ignore in scripts/e2e-affected.mjs has a
// carve-out for this folder so those loads are not invisible to the plan. Measured 2026-08-30: the
// branch that grew the library from 5 files to 23 got a green CI run with every E2E shard SKIPPED,
// because the plan saw only ignored `docs/` paths - a green gate over zero specs. The rule covers
// the WHOLE folder, not just `*.svg`, so it agrees with that carve-out: a path the ignore admits
// and no rule maps is `unmapped`, which escalates to the full suite. Adding a preview image here
// would otherwise run 100+ specs to prove nothing.
// covers: docs/svg-samples/**

import { test, expect, type BrowserContext, type TestInfo, type FrameLocator, type Page, type Route } from '@playwright/test';
import { addToProductionFromFinish, finishIntoNewEditor, openExportWindow } from './_create';
import { pathToFileURL } from 'node:url';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import nodePath from 'node:path';
import JSZip from 'jszip';
import { awaitDurableReady, settleDurableWrites } from './_durable';
import { relayServe, routeOrigin } from './_relay';
import {
  bindEveryTextLayer,
  boxGrowOf,
  dropSvg,
  intoProduction,
  rowLabelled,
  tutorialShot,
  tutorialShotAt,
  QUIZ_SVG,
  SCORE_SVG,
  SCOREBUG_SVG,
  TIMER_SVG,
  VOTE_SVG,
} from './_svg-import';
import { openWorkspace } from './_workspace';
import { addQuestion, addResults, goLive, stopLive } from './_interaction';
import { installDoor } from './_door';

// This file serves documents the app does not boot; they need the door too (e2e/_door.ts).
test.beforeEach(({ context }) => installDoor(context));

// IMPORTED ARTWORK THAT BEHAVES (docs/GRAPHIC_BEHAVIOUR_PLAN.md).
//
// The two September cases, each walked the way a person walks it: drop the SVG on the Import
// door, map it, add it to a production, and drive it from the operator's own controls.
//
//  1. THE PLAIN SCOREBOARD needs no behaviour at all, and this spec exists partly to keep that
//     true. A numeric SVG layer becomes an `ftype: number` field, and every control surface
//     renders a number field as a ± stepper with no per-template code (src/control/controlModel.ts).
//     The assertions below are therefore about the GENERIC pipeline: the stepper reaches the live
//     cue, a bump is a partial single-field update (so the entrance never replays), and the
//     figure survives a reload. That road did not go away when the score BEHAVIOUR shipped
//     (case 4) - it is still what a board with no behaviour bound gets, and it is still the
//     typed-correction road on a board that has one.
//  2. THE QUIZ is the pilot. Its machine and its buttons are the catalog answer board's, reused;
//     what is new is that the drawn STATES are the designer's own layers, shown and hidden by
//     the machine. The assertions reach inside the on-air renderer and read which of those
//     layers is actually lit.
//  3. THE LIVE VOTE is the third behaviour (docs/GRAPHIC_BEHAVIOUR_PLAN.md §12) and the first one
//     that reaches OUTSIDE the graphic: the counts come from the audience plane, which has
//     counted votes since Phase 6 and had nowhere to put them on artwork somebody drew. The walk
//     is therefore the whole join — drop, bind, open a vote, drive votes through the offline
//     provider's simulator, stage the counts, take the cue, and read the bars in the renderer.
//  4. THE SCORE TRACKER is the fourth (https://github.com/NoaCG/NoaCG-Studio/blob/01f6cfd26c21be5205177e7f2b540c7fb06f9bb4/docs/backlog/scoreboard-behaviour.md), and it is the other
//     half of what 2026-09-12 needs. What is new about it is the OPERATOR'S three verbs rather
//     than the paint: one press adds a point AND plays the designer's flash, one takes both back,
//     one starts a new game. So its walk drives all three from the dashboard and reads both the
//     figures and the drawn layers in the renderer - a scoreboard that says the wrong number is
//     the only failure this graphic can really have.
//
// The first two fixtures are the SHIPPED SAMPLES (docs/svg-samples/) rather than copies: the
// files a designer is handed are the files the tests walk, so the two cannot drift. The vote
// board and the four-team score board are corpus fixtures (e2e/fixtures/svg-corpus/), because
// neither is offered as a sample.


/**
 * FRAMES FOR A HUMAN, off by default.
 *
 * `NOACG_SHOTS=<dir> npx playwright test import-svg-behaviour` writes one PNG per beat of the
 * walk there. A green assertion says the class is on the right layer; it does not say the board
 * LOOKS right, and this pilot's whole question is what a state looks like on somebody else's
 * artwork — so the frames exist to be looked at, and the suite stays fast when nobody is.
 */
const SHOTS = process.env.NOACG_SHOTS ?? '';
async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false });
}

/** The offline walk starts from a cold /app; the live one arrives already signed in, which is
 *  why the shared helper does not navigate. */
async function openImportDoor(page: Page, fixture: string) {
  await page.goto('/app');
  await dropSvg(page, fixture);
}


// THIS WALK IS ALSO THE TUTORIAL PACK'S CAMERA (docs/tutorials/first-graphic/).
//
// It is the only test anywhere that takes a SHIPPED sample down the whole road a first-time user
// takes - the Import door, the five wizard steps, a production, and the operator's four verbs - so
// the pack's screenshots are captured here rather than by a script of their own. `tutorialShot` is
// a no-op unless NOACG_TUTORIAL_SHOTS names a directory, and the pack's README carries the one
// command that fills it. Renaming a step, or moving a beat, means re-shooting the pack: the
// INSTRUCTIONS file names each frame by the step it belongs to.
test('imported scoreboard: a numeric layer is a ± stepper that acts on air, and survives a reload', async ({ page }) => {
  await openImportDoor(page, SCOREBUG_SVG);

  await bindEveryTextLayer(page);
  await expect(page.getByTestId('map-svg-fields')).toContainText('7 of 7');

  await shot(page, '1-scoreboard-mapping');
  // The rest of the Fields step, which is below the fold at every window size the suite uses.
  await tutorialShotAt(page, 'step-4b-what-it-does', page.getByTestId('map-svg-behaviour'));
  await tutorialShotAt(page, 'step-4c-pictures-and-fonts', page.getByTestId('map-svg-fonts'));

  await intoProduction(page, 'Match scorebug', 'Saturday Match');
  await settleDurableWrites(page);

  // The artwork draws its own type and fills, so Adjust offers place and size and says what else
  // it does in one line, with no Type or Colour row that would change nothing (playout-adjustments
  // spec AC-10). Closed again, so the pack's frames below are unchanged.
  await page.getByTestId('cue-adjust-toggle').click();
  await expect(page.getByTestId('adjust-place')).toBeVisible();
  await expect(page.getByTestId('adjust-larger')).toBeVisible();
  await expect(page.getByTestId('adjust-style-none')).toHaveText('Type and colour: as designed (imported artwork)');
  await expect(page.getByTestId('adjust-type')).toHaveCount(0);
  await expect(page.getByTestId('adjust-colour')).toHaveCount(0);
  await page.getByTestId('cue-adjust-toggle').click();

  // The scores arrived as NUMBER fields, so the panel offers them as steppers — the generic
  // control model doing it, with nothing in this template asking for it.
  const live = page.getByTestId('live-block');
  await expect(live).toContainText('Home score');
  await expect(live).toContainText('Away score');

  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('action-log')).toContainText('Took');
  await tutorialShot(page, 'step-8-on-air');

  // Two up, one down, from the LIVE controls.
  const homePlus = live.getByTestId('live-number-f1-up');
  const awayMinus = live.getByTestId('live-number-f2-down');
  await homePlus.click();
  await homePlus.click();
  await awayMinus.click();

  const home = page.getByTestId('cue-field-f1');
  const away = page.getByTestId('cue-field-f2');
  await shot(page, '2-scoreboard-bumped');
  await tutorialShot(page, 'step-9-score-bumped');
  await expect(home).toHaveValue('4'); // drawn as 2
  await expect(away).toHaveValue('0'); // drawn as 1

  // THE ENTRANCE MUST NOT REPLAY. A bump is a partial update carrying one field, so the log
  // records updates and nothing else — one "Played in" for the take, and no second one.
  // Scoped to the ROWS: the collapsed summary repeats the newest line, so an unscoped text
  // match counts the latest entry twice.
  const log = page.getByTestId('action-log-row');
  await expect(log.filter({ hasText: 'Updated 1 field' })).toHaveCount(3);
  await expect(log.filter({ hasText: 'Played in' })).toHaveCount(1);

  // THE OTHER HALF OF THE OPERATOR'S ROAD, and the half a first-timer gets wrong. The ± stepper
  // above pushes on its own press; a TYPED value does not - it is staged until Update, and the
  // panel says so. `/docs#first-air` is written on exactly that difference, and this is the walk
  // that keeps the product's behaviour and the page's promise together on an IMPORTED board.
  // playout-drills.spec.ts holds the same contract for a catalog graphic; what is new here is
  // that the value reaching air is a text node inside somebody else's artwork.
  const program = page.frameLocator('[data-testid="program-stage"] iframe');
  const unsent = page.getByTestId('cue-unsent');
  await page.getByTestId('cue-field-f0').fill('Ilves');
  await expect(unsent).toContainText('not on PROGRAM yet');
  await expect(program.locator('#f0')).not.toHaveText('Ilves');
  // Scrolled to the unsent note for the pack: it sits at the TOP of the cue editor, and driving
  // the live number buttons has left the editor scrolled past it. The monitors do not scroll, so
  // one frame can carry both halves of this beat - the warning, and air still showing the old
  // name - which is the whole reason the beat exists.
  await tutorialShotAt(page, 'step-10-typed-not-on-air', unsent);

  await page.getByTestId('verb-update').click();
  await expect(program.locator('#f0')).toHaveText('Ilves');
  await expect(unsent).not.toContainText('not on PROGRAM yet');
  await tutorialShotAt(page, 'step-11-updated', unsent);

  // Out plays the graphic off, and the tally returns to honest silence.
  await page.getByTestId('verb-out').click();
  await expect(page.getByTestId('live-cue-chip')).toContainText('nothing on air');
  await tutorialShot(page, 'step-12-off-air');

  // And the figures are the production's, not the session's. A bump edits the cue DRAFT, which
  // flushes into the Show record on a 300 ms idle (ProductionPage `editDraft`) — so the wait is
  // for the debounce first and the disk second, exactly as production-persistence.spec.ts does.
  // Reloading inside that window is what a dropped laptop does, and the score would be the
  // aired one rather than the stored one.
  await page.waitForTimeout(300);
  await settleDurableWrites(page);
  await page.reload();
  await expect(page.getByTestId('cue-field-f1')).toHaveValue('4');
  await expect(page.getByTestId('cue-field-f2')).toHaveValue('0');
});

test('imported score board: four teams are proposed, and one press adds a point and plays the flash', async ({ page }) => {
  // TWO OR MORE TEAMS, DISCOVERED FROM THE ARTWORK (owner, 2026-09-03: "a simple score tracker
  // with two or more teams"). Every scoreboard this suite walked before this one had two, so
  // nothing measured whether four rows survive the door - and four is the shape the 2026-09-12
  // production actually needs, because it is a class quiz with four groups rather than a match.
  test.slow(); // the import, a production, a take, and eight presses read in the renderer
  await openImportDoor(page, SCORE_SVG);

  // THE PROPOSAL (draft.ts proposeScoreBinding). A designer who named layers the way
  // docs/SVG_AUTHORING.md section 5b tells them to opens this step with every picker filled. It
  // is an accelerator, never a gate - each of these is a select the author can change.
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('score');
  await expect(page.getByTestId('map-svg-score-count')).toHaveValue('4');
  for (const at of [0, 1, 2, 3]) {
    const n = at + 1;
    await expect(page.getByTestId(`map-svg-score-name-${at}`).locator('option:checked')).toHaveText(`Team ${n}`);
    await expect(page.getByTestId(`map-svg-score-figure-${at}`).locator('option:checked')).toHaveText(`Score ${n}`);
    // The flashes are switched off in the file, which is how a reader tells a moment from base
    // artwork in a list of groups.
    await expect(page.getByTestId(`map-svg-score-flash-${at}`).locator('option:checked')).toHaveText(
      `Flash ${n} (hidden)`,
    );
  }
  await expect(page.getByTestId('map-svg-score-final').locator('option:checked')).toHaveText('Full time (hidden)');

  // NOTHING IS TAKEN AWAY FROM THE OPERATOR, which is the difference from the vote board. A
  // team's name and its figure are things somebody TYPES and bumps, so all nine layers stay
  // fields - and the step must not claim otherwise.
  await expect(page.getByTestId('map-svg-poll-driven')).toHaveCount(0);
  await expect(page.getByTestId('map-svg-fields')).toContainText('9 of 9');

  await shot(page, '15-score-mapping');
  await intoProduction(page, 'Class quiz board', 'Friday Quiz');
  await settleDurableWrites(page);

  // THE BUTTONS ARE THE MACHINE'S, and the SECTION is the designer's own word for that team -
  // the survey's label finding (docs/SCORE_CONTROL_SURVEY.md §5): every product writes the signed
  // amount on the key and lets the column say whose it is.
  const actions = page.getByTestId('cue-actions');
  for (const n of [1, 2, 3, 4]) await expect(actions).toContainText(`Team ${n}`);
  await expect(actions).toContainText('New game');
  await expect(actions).toContainText('Full time');
  await expect(actions).toContainText('Clear flash');

  // …and the SCORES ARE STILL ± STEPPERS beside them. That is the survey's second correction
  // road - typing the true score, for when the operator has lost track rather than fumbled - and
  // it exists here for free precisely because the behaviour did NOT take the fields over.
  for (const n of [1, 2, 3, 4]) await expect(page.getByTestId('live-block').getByRole('button', { name: new RegExp(`Score ${n}\\b`) })).toHaveCount(2);

  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('action-log')).toContainText('Took');

  const air = page.frameLocator('[data-testid="program-stage"] iframe');
  const flashOn = (n: number) => expect(air.locator(`[data-noacg-role~="team.flash/${n}"]`)).toHaveClass(/imported-design-on/);
  const flashOff = (n: number) => expect(air.locator(`[data-noacg-role~="team.flash/${n}"]`)).not.toHaveClass(/imported-design-on/);

  // Nothing is lit on arrival: every drawn state starts hidden and the entrance is not a verdict.
  for (const n of [1, 2, 3, 4]) await flashOff(n);
  await expect(air.locator('[data-noacg-role~="final"]')).not.toHaveClass(/imported-design-on/);

  // ── ONE PRESS IS A POINT AND A MOMENT ───────────────────────────────────────────────────────
  //
  // The figure rides the SAME press as the flash (`adjust`), so the machine applies both together
  // or neither - the owner's 2026-08-23 ruling, "no reason to play the goal animation if the
  // number doesn't change", reaching artwork somebody else drew. Read in three places, because
  // any two of them can agree while the third is the one the audience sees: the operator's own
  // box, the drawn figure on air, and the drawn moment.
  await page.getByTestId('cue-action-score1').click();
  await expect(page.getByTestId('cue-field-f2')).toHaveValue('1');
  await expect(air.locator('#f2')).toHaveText('1');
  await flashOn(1);
  await shot(page, '16-score-team-one');

  // WHICH ROW FLASHED IS DATA, NOT A STATE (scoreBehaviour.ts). There is one Flash state and the
  // row is read from the figure that moved, so a point for team three moves the flash to three -
  // a machine with a state per team would have needed four near-identical states, which
  // docs/STATE_MACHINE_SCHEMA.md forbids in as many words.
  await page.getByTestId('cue-action-score3').click();
  await expect(page.getByTestId('cue-field-f6')).toHaveValue('1');
  await flashOn(3);
  await flashOff(1);

  // A second point while the flash is still up is the SELF-TRANSITION: it replays the moment and
  // bumps again, rather than being dropped by the guard.
  await page.getByTestId('cue-action-score3').click();
  await expect(page.getByTestId('cue-field-f6')).toHaveValue('2');
  await flashOn(3);

  // ── THE CORRECTION TAKES THE FLASH DOWN WITH THE POINT ──────────────────────────────────────
  //
  // Operators mis-press, and a press that should not have happened has to leave nothing of itself
  // behind - the point AND the moment - or the operator is left pressing a second button to
  // finish undoing the first.
  await page.getByTestId('cue-action-unscore3').click();
  await expect(page.getByTestId('cue-field-f6')).toHaveValue('1');
  await expect(air.locator('#f6')).toHaveText('1');
  for (const n of [1, 2, 3, 4]) await flashOff(n);
  await shot(page, '17-score-corrected');

  // Full time is the match's own end, and it is the designer's own plate.
  await page.getByTestId('cue-action-final').click();
  await expect(air.locator('[data-noacg-role~="final"]')).toHaveClass(/imported-design-on/);
  await shot(page, '18-score-full-time');

  // ── NEW GAME IS ONE PRESS, AND IT REACHES THE CUE ───────────────────────────────────────────
  //
  // This is what `MachineControl.set` was added for. `payload` rides a field at whatever it
  // reads and `adjust` rides it moved by a delta; neither can say "make it zero". Written instead
  // as a runtime call it would have zeroed the graphic and left the operator's boxes reading 1
  // and 1 - so the next ✎ Update would put the old score straight back on air. Both halves are
  // asserted for exactly that reason: the boxes AND the renderer.
  await page.getByTestId('cue-action-newGame').click();
  for (const f of ['f2', 'f4', 'f6', 'f8']) await expect(page.getByTestId(`cue-field-${f}`)).toHaveValue('0');
  await expect(air.locator('#f2')).toHaveText('0');
  await expect(air.locator('#f6')).toHaveText('0');
  // …and the board is live again, with nothing left of the last game.
  await expect(air.locator('[data-noacg-role~="final"]')).not.toHaveClass(/imported-design-on/);
  for (const n of [1, 2, 3, 4]) await flashOff(n);
  await shot(page, '19-score-new-game');

  // THE FIGURES ARE THE PRODUCTION'S, NOT THE SESSION'S - the same debounce-then-disk wait the
  // stepper walk above makes, because a press that only aired would be lost by a dropped laptop.
  await page.getByTestId('cue-action-score2').click();
  await expect(page.getByTestId('cue-field-f4')).toHaveValue('1');
  await page.waitForTimeout(300);
  await settleDurableWrites(page);
  await page.reload();
  await expect(page.getByTestId('cue-field-f4')).toHaveValue('1');
});

test('imported score board: NEW GAME zeroes the scores on the EXPORTED controller too', async ({ page, context }) => {
  test.setTimeout(180_000);
  // PARITY IS THE POINT (docs/CONTROL_PANEL_PARITY.md §4). The exported controller ships without
  // controlModel.ts, so it carries its OWN copy of the payload rule - and `set` is the third
  // member of that rule, added for this graphic. A reset that works in the cockpit and not in the
  // package is a reset a class loses on the night the network dies, which is exactly when they
  // are operating from the package.
  //
  // Asserted on the WIRE and on the controller's own box, the way the catalog board's `adjust` is
  // (e2e/production-controls.spec.ts): one row, the event carrying every score at zero, and the
  // number boxes moved with it so a later ⟳ TAKE cannot put the old game back.
  await openImportDoor(page, SCORE_SVG);
  await intoProduction(page, 'Class quiz board', 'Package Night');
  await settleDurableWrites(page);

  const b64 = await page.evaluate(async (production) => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const fresh = shows.loadShows().find((s) => s.name === production)!;
    return (await buildShowZipFor(fresh, 'html-overlay')).generateAsync({ type: 'base64' });
  }, 'Package Night');

  const zip = await JSZip.loadAsync(b64, { base64: true });
  const files = new Map<string, string>();
  for (const n of Object.keys(zip.files)) {
    if (!zip.files[n].dir && /\.(html|json)$/.test(n)) {
      files.set(n.replace(/^[^/]+\//, ''), await zip.file(n)!.async('string'));
    }
  }
  const manifest = JSON.parse(files.get('payload.json')!) as { graphics: { file: string }[] };
  const { serve, rows } = relayServe(files);
  const origin = 'http://package-night.local';

  const air = await context.newPage();
  await routeOrigin(air, origin, serve);
  await air.goto(`${origin}/${manifest.graphics[0].file}?stream=program`, { waitUntil: 'load' });
  const ctl = await context.newPage();
  await routeOrigin(ctl, origin, serve);
  await ctl.goto(`${origin}/controller.html`, { waitUntil: 'load' });
  await ctl.locator('.cue').first().click();
  await ctl.locator('#v-take').click();
  await expect(air.locator('#f2')).toHaveText('0', { timeout: 10_000 });

  const programEvents = () =>
    rows
      .filter((r) => r.stream === 'program' && (r.msg as { t: string }).t === 'event')
      .map((r) => r.msg as { event: string; payload?: Record<string, string> });

  // Two points on two different teams, so the reset has something real to undo.
  const events = ctl.locator('#editor-events');
  await events.getByRole('button', { name: '⚡ +1' }).first().click();
  await expect(air.locator('#f2')).toHaveText('1', { timeout: 10_000 });
  await events.getByRole('button', { name: '⚡ +1' }).nth(2).click();
  await expect(air.locator('#f6')).toHaveText('1', { timeout: 10_000 });

  await events.getByRole('button', { name: '⚡ New game' }).click();
  // The press reaches the relay after the click has returned.
  await expect.poll(() => programEvents().at(-1)?.event).toBe('newGame');
  const reset = programEvents().at(-1)!;
  // EVERY score rides, not only the two that moved: the wire says what the board should read, so
  // a renderer that missed an earlier press still lands on the same game.
  expect(reset.payload).toEqual({ f2: '0', f4: '0', f6: '0', f8: '0' });
  await expect(air.locator('#f2')).toHaveText('0', { timeout: 10_000 });
  await expect(air.locator('#f6')).toHaveText('0', { timeout: 10_000 });

  // …and the controller's own boxes moved with it, which is the half a runtime-only reset loses:
  // a ⟳ re-take must not put the old score back.
  await ctl.locator('#v-update').click();
  await expect(air.locator('#f2')).toHaveText('0', { timeout: 10_000 });
  await expect(air.locator('#f6')).toHaveText('0', { timeout: 10_000 });

  // THE THIRD OPERATOR SURFACE IS DRIVEN BY ITS OWN WALK, below ("the CasparCG package's
  // standalone panel drives the imported score board"). It was withdrawn when this test was
  // written, because the panel never paired: the CasparCG package did not contain one, which
  // read as a pairing defect on imported artwork and was neither. The section below tells the
  // whole story.

  await ctl.close();
  await air.close();
});

test('a drawing that may be a scoreboard offers it by name, and one press fills its boxes', async ({ page }) => {
  // Three clubs and three figures could be a league table, so nothing is applied (typeReading.ts):
  // the likely types stand beside the list, and the press binds what the drawing read as.
  await openImportDoor(page, fileURLToPath(new URL('./fixtures/jev-svg/dev/scoreboard-3.svg', import.meta.url)));
  const kind = page.getByTestId('map-svg-behaviour-kind');
  await expect(page.getByTestId('map-svg-type-offers')).toBeVisible();
  await expect(kind).toHaveValue('none');
  await page.getByTestId('map-svg-type-offer-score').click();
  await expect(kind).toHaveValue('score');
  await expect(page.getByTestId('map-svg-type-offers')).toHaveCount(0);
  await expect(page.getByTestId('map-svg-behaviour-missing')).toHaveCount(0);
  // The author's own answer stands: nothing is offered or applied again.
  await kind.selectOption('none');
  await expect(kind).toHaveValue('none');
  await expect(page.getByTestId('map-svg-type-offers')).toHaveCount(0);
});

test('the type is read off the drawing even when the author goes from the drop straight to Finish', async ({ page }) => {
  await page.goto('/app');
  await page.locator('[data-entry="import-graphic"]').click();
  await page.locator('.wz-drop input[type="file"]').setInputFiles(fileURLToPath(new URL('./fixtures/svg-corpus/student-illustrator-scoreboard.svg', import.meta.url)));
  await expect(page.getByTestId('import-svg-card')).toBeVisible();
  await page.getByTestId('wz-skip-to-finish').click();
  await expect(page.locator('.wz-modal')).toContainText('scoreboard');
});

test('imported quiz: drawn layers are proposed from their names, and the operator drives select → lock → reveal', async ({ page }) => {
  await openImportDoor(page, QUIZ_SVG);

  // THE PROPOSAL (draft.ts proposeQuizBinding): a designer who named layers the obvious way
  // opens this step with every picker already filled. It is an accelerator, never a gate —
  // each of these is a select the author can change.
  const behaviour = page.getByTestId('map-svg-behaviour');
  await expect(behaviour).toBeVisible();
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('quiz');
  await expect(page.getByTestId('map-svg-quiz-count')).toHaveValue('4');
  for (const [at, letter] of ['A', 'B', 'C', 'D'].entries()) {
    await expect(page.getByTestId(`map-svg-quiz-answer-${at}`)).toContainText(`Answer ${letter}`);
    // The drawn states, matched by letter and state word off the layer NAMES.
    for (const state of ['selected', 'correct', 'wrong']) {
      const picker = page.getByTestId(`map-svg-quiz-${state}-${at}`);
      await expect(picker.locator('option:checked')).toContainText(`${letter} ${state === 'selected' ? 'selected' : state}`);
    }
  }
  await expect(page.getByTestId('map-svg-quiz-locked').locator('option:checked')).toContainText('Locked in');

  await shot(page, '3-quiz-mapping');
  await intoProduction(page, 'Olympics quiz', 'Quiz Night');
  await settleDurableWrites(page);

  // THE BUTTONS ARE THE MACHINE'S. Nothing here is declared per template: every operator event
  // an arrow carries became a button, and the audience event — whose branch this pilot drops —
  // is simply absent rather than dead.
  const actions = page.getByTestId('cue-actions');
  await expect(actions).toContainText('Select answer');
  await expect(actions).toContainText('Lock it in');
  await expect(actions).toContainText('Reveal correct');
  await expect(actions).not.toContainText('audience');

  // Set the answer key, then take it to air; the pick is one press once it is live.
  // Few enough options that the control model renders a segmented picker rather than a select.
  await page.getByTestId('cue-field-f5-opt-C').click();
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('action-log')).toContainText('Took');

  // The PROGRAM renderer is what the audience sees. `frameLocator` reaches into it through CDP
  // even though the iframe carries no allow-same-origin (see e2e/_frame.ts).
  const air = page.frameLocator('[data-testid="program-stage"] iframe');
  const lit = () => air.locator('.imported-design-look.imported-design-on');

  await page.getByTestId('cue-pick-select-B').click();
  await expect(lit()).toHaveCount(1);
  await expect(air.locator('[data-noacg-role~="answer.selected/B"]')).toHaveClass(/imported-design-on/);
  await shot(page, '4-quiz-selected');

  await page.getByRole('button', { name: /Lock it in/ }).click();
  await expect(air.locator('[data-noacg-role~="locked"]')).toHaveClass(/imported-design-on/);
  // The pick stays up through the lock — two states showing, which is the moment itself.
  await expect(air.locator('[data-noacg-role~="answer.selected/B"]')).toHaveClass(/imported-design-on/);
  await shot(page, '5-quiz-locked');

  await page.getByRole('button', { name: 'Reveal correct', exact: true }).click();
  // C is the key: its row lights, the other three take the wrong treatment.
  await expect(air.locator('[data-noacg-role~="answer.correct/C"]')).toHaveClass(/imported-design-on/);
  for (const row of ['A', 'B', 'D']) {
    await expect(air.locator(`[data-noacg-role~="answer.wrong/${row}"]`)).toHaveClass(/imported-design-on/);
  }
  await expect(air.locator('[data-noacg-role~="answer.correct/A"]')).not.toHaveClass(/imported-design-on/);
  await shot(page, '6-quiz-revealed');
});

test('a quiz clock plate stays visible rather than becoming its Locked moment', async ({ page }, testInfo) => {
  // A plate named Clock box is ordinary artwork, even beside a quiz with no drawn lock badge.
  // The old substring match read its "lock" as Locked and hid the plate until Lock it in.
  const source = readFileSync(QUIZ_SVG, 'utf8')
    .replace(/<g id="Locked_x20_in"[\s\S]*?<\/g>/, '')
    .replace('</svg>', `<rect id="clock-plate" data-name="Clock box" x="800" y="880" width="320" height="88" fill="#161b24"/>
      <text id="Clock" data-name="Clock" x="960" y="940" font-size="44" fill="#fff" text-anchor="middle">12:00</text></svg>`);
  mkdirSync(testInfo.outputPath(), { recursive: true });
  const file = testInfo.outputPath('quiz-clock.svg');
  writeFileSync(file, source);
  await openImportDoor(page, file);
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('quiz');
  await expect(page.getByTestId('map-svg-quiz-locked').locator('option:checked')).toContainText('NoaCG');
  await page.getByTestId('map-svg-clock-mode').selectOption('duration');
  await intoProduction(page, 'Quiz with clock', 'Quiz Night');
  await settleDurableWrites(page);
  await page.getByTestId('verb-take').click();
  const air = page.frameLocator('[data-testid="program-stage"] iframe');
  const plate = air.locator('[data-name="Clock box"]');
  await expect(plate).toBeVisible();
  await expect(plate).not.toHaveAttribute('data-noacg-role', /locked/);
  await expect(air.locator('.imported-design-clock')).toHaveText(/^11:5\d$/);
  await shot(page, 'quiz-clock-plate-on-air');
  await page.getByTestId('cue-pick-select-B').click();
  await page.getByRole('button', { name: /Lock it in/ }).click();
  await expect(air.locator('[data-noacg-default="locked"]')).toHaveClass(/imported-design-on/);
  await expect(plate).toBeVisible();
});

test('the proposal reads evidence, not order: answer rows with bars are a vote, and a heading is not a row', async ({ page }, testInfo) => {
  // TWO FILED DEFECTS OF THE MODULE-ERA DETECTOR (docs/backlog/, 2026-09-05), both from the same
  // shape - each behaviour carried its own regexes and an order-sensitive dispatcher chose the
  // first that answered. `Answer 1` rows always read as a QUIZ because the quiz was asked first,
  // even beside three bars nothing but a vote has; and a heading called `Options` was read as
  // option S, so the audience's first option overwrote the heading on air. One tokenizer and one
  // scorer over every recipe's words (templates/behaviours/naming.ts) is the fix, and this is
  // the file that would have caught both.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080">
  <g id="Board"><rect x="0" y="700" width="1920" height="380" fill="#111"/></g>
  <text id="Options" data-name="Options" x="120" y="760" font-family="Arial" font-size="30" fill="#fff">OPTIONS</text>
  <text id="Answer_x20_1" data-name="Answer 1" x="120" y="820" font-family="Arial" font-size="30" fill="#fff">Keep the crest</text>
  <text id="Answer_x20_2" data-name="Answer 2" x="120" y="880" font-family="Arial" font-size="30" fill="#fff">New crest</text>
  <text id="Answer_x20_3" data-name="Answer 3" x="120" y="940" font-family="Arial" font-size="30" fill="#fff">Ask the members</text>
  <g id="Rails">
    <rect id="Bar_x20_1" data-name="Bar 1" x="560" y="800" width="1000" height="36" fill="#f6a623"/>
    <rect id="Bar_x20_2" data-name="Bar 2" x="560" y="860" width="1000" height="36" fill="#f6a623"/>
    <rect id="Bar_x20_3" data-name="Bar 3" x="560" y="920" width="1000" height="36" fill="#f6a623"/>
  </g>
</svg>`;
  const file = testInfo.outputPath('answers-with-bars.svg');
  writeFileSync(file, svg);
  await openImportDoor(page, file);

  // A vote, with exactly the three rows the designer drew - the heading is not a fourth.
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('poll');
  await expect(page.getByTestId('map-svg-poll-count')).toHaveValue('3');
  for (const at of [0, 1, 2]) {
    await expect(page.getByTestId(`map-svg-poll-label-${at}`).locator('option:checked')).toHaveText(`Answer ${at + 1}`);
    await expect(page.getByTestId(`map-svg-poll-bar-${at}`).locator('option:checked')).toHaveText(`Bar ${at + 1}`);
  }
  // …and the heading stays an ordinary field the operator can retype.
  await expect(page.getByTestId('map-svg-fields')).toContainText('1 of 4');
});

test('switches and a choice: hidden layers named show: and choice: get their own buttons, beside a quiz', async ({ page }, testInfo) => {
  // THE UNIVERSAL FLOOR (docs/SVG_BEHAVIOUR_PLAN.md §7c). An award card's winner name, a sponsor
  // tag, a status bug's three looks - none of these is a behaviour anybody writes a recipe for,
  // and all of them are a hidden layer that is either up or not. Two prefixes make them arrive
  // bound; every hidden layer no recipe claimed is offered the same two answers in the step. And
  // it is the first COMPOSITION: a switch and a choice beside a quiz are three parallel groups
  // and disjoint role sets on one graphic, which the machine always allowed and the binding never
  // did.
  test.slow();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080">
  <g id="Board"><rect x="0" y="600" width="1920" height="480" fill="#111"/></g>
  <text id="Question" data-name="Question" x="120" y="700" font-family="Arial" font-size="40" fill="#fff">Which is the capital?</text>
  <text id="Answer_x20_A" data-name="Answer A" x="120" y="800" font-family="Arial" font-size="32" fill="#fff">Helsinki</text>
  <text id="Answer_x20_B" data-name="Answer B" x="120" y="880" font-family="Arial" font-size="32" fill="#fff">Turku</text>
  <g id="A_x20_selected" data-name="A selected" display="none"><rect x="100" y="770" width="600" height="44" fill="#f6a623"/></g>
  <g id="B_x20_selected" data-name="B selected" display="none"><rect x="100" y="850" width="600" height="44" fill="#f6a623"/></g>
  <g id="show_x3A_Sponsor" data-name="show:Sponsor" display="none"><rect x="1500" y="640" width="300" height="80" fill="#2a6"/></g>
  <g id="choice_x3A_Status_x2F_Live" data-name="choice:Status/Live" display="none"><rect x="1500" y="900" width="200" height="60" fill="#c33"/></g>
  <g id="choice_x3A_Status_x2F_Replay" data-name="choice:Status/Replay" display="none"><rect x="1500" y="900" width="200" height="60" fill="#36c"/></g>
</svg>`;
  const file = testInfo.outputPath('quiz-with-extras.svg');
  writeFileSync(file, svg);
  await openImportDoor(page, file);

  // The quiz is proposed from its words; the three prefixed layers arrive as a switch and a
  // choice, and the step names them the operator's way.
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('quiz');
  const extras = page.getByTestId('map-svg-extras');
  await expect(extras).toBeVisible();
  await expect(extras).toContainText('1 switch · 1 choice');
  const rows = extras.locator('[data-testid^="map-svg-extra-use-"]');
  await expect(rows).toHaveCount(3);
  await expect(extras.locator('input[value="Sponsor"]')).toHaveCount(1);
  await expect(extras.locator('input[value="Status"]')).toHaveCount(2);

  await intoProduction(page, 'Capital quiz', 'Quiz Night');
  await settleDurableWrites(page);

  // THREE BUTTON SETS ON ONE PAGE: the quiz's arc, the switch's pair, the choice's options.
  const actions = page.getByTestId('cue-actions');
  await expect(actions).toContainText('Select answer');
  await expect(actions).toContainText('Show Sponsor');
  await expect(actions).toContainText('Hide Sponsor');
  await expect(actions).toContainText('Live');
  await expect(actions).toContainText('Replay');

  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('action-log')).toContainText('Took');
  const air = page.frameLocator('[data-testid="program-stage"] iframe');
  const lit = (token: string) => expect(air.locator(`[data-noacg-role~="${token}"]`)).toHaveClass(/imported-design-on/);
  const dark = (token: string) => expect(air.locator(`[data-noacg-role~="${token}"]`)).not.toHaveClass(/imported-design-on/);

  // Nothing is lit on arrival.
  await dark('switch.sponsor.on');
  await dark('choice.status.option/LIVE');

  // The switch: its own group, its own reported field, and the layer follows the press.
  await page.getByRole('button', { name: /Show Sponsor/ }).click();
  await lit('switch.sponsor.on');
  await expect(page.getByRole('button', { name: /Show Sponsor/ })).toBeDisabled();
  await page.getByRole('button', { name: /Hide Sponsor/ }).click();
  await dark('switch.sponsor.on');

  // The choice: one shows at a time.
  await actions.getByRole('button', { name: /Live$/ }).click();
  await lit('choice.status.option/LIVE');
  await dark('choice.status.option/REPLAY');
  await actions.getByRole('button', { name: /Replay$/ }).click();
  await lit('choice.status.option/REPLAY');
  await dark('choice.status.option/LIVE');

  // …and the quiz still selects beside them: composition changed nothing about the arc.
  await page.getByTestId('cue-pick-select-A').click();
  await lit('answer.selected/A');
  await lit('choice.status.option/REPLAY');
  await shot(page, '26-quiz-with-switch-and-choice');
});

test('an undrawn quiz moment wears NoaCG’s own look, and a drawn one replaces it', async ({ page }) => {
  // THE MOMENT LADDER (docs/SVG_STATES_FROM_ARTWORK.md, ratified 2026-09-03). The owner imported a
  // quiz board with nothing hidden, pressed every button, and watched the Program monitor not
  // change by one pixel - the machine was flawless and invisible. Rung 1 is the fix: a moment the
  // designer did not draw is painted by NoaCG, one neutral look per kind, built by the shipped
  // runtime from the row's own geometry so it is the same on every road. This is that board.
  test.slow();
  const PLAIN = fileURLToPath(new URL('./fixtures/svg-corpus/illustrator-quiz-board-multiline.svg', import.meta.url));
  await openImportDoor(page, PLAIN);
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('quiz');
  // Every moment picker says what will happen when nothing is drawn, rather than "not drawn".
  await expect(page.getByTestId('map-svg-quiz-selected-0').locator('option:checked')).toContainText('NoaCG');
  await expect(page.getByTestId('map-svg-quiz-locked').locator('option:checked')).toContainText('NoaCG');

  await intoProduction(page, 'Plain quiz', 'Quiz Night');
  await settleDurableWrites(page);
  await page.getByTestId('cue-field-f5-opt-C').click();
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('action-log')).toContainText('Took');

  const air = page.frameLocator('[data-testid="program-stage"] iframe');
  const made = (token: string) => air.locator(`[data-noacg-default="${token}"]`);

  // Nothing is painted until a state says so.
  await page.getByTestId('cue-pick-select-B').click();
  await expect(made('answer.selected/B')).toHaveClass(/imported-design-on/);
  // The default rings the row's own panel, drawn in the artwork's units: a real box, not a dot.
  const ring = await made('answer.selected/B').locator('rect').first().evaluate((el) => ({
    w: Number(el.getAttribute('width')),
    h: Number(el.getAttribute('height')),
  }));
  expect(ring.w).toBeGreaterThan(200);
  expect(ring.h).toBeGreaterThan(20);
  await expect(made('answer.selected/A')).not.toHaveClass(/imported-design-on/);

  await page.getByRole('button', { name: /Lock it in/ }).click();
  await expect(made('locked')).toHaveClass(/imported-design-on/);
  await expect(made('locked').locator('text')).toHaveText('LOCKED IN');

  await page.getByRole('button', { name: 'Reveal correct', exact: true }).click();
  await expect(made('answer.correct/C')).toHaveClass(/imported-design-on/);
  await expect(made('answer.wrong/A')).toHaveClass(/imported-design-on/);
  await expect(made('answer.wrong/B')).toHaveClass(/imported-design-on/);
  await expect(made('answer.correct/A')).not.toHaveClass(/imported-design-on/);
  await shot(page, '27-quiz-default-looks');
});

test('the quiz\u2019s first option: no lock, and Reveal correct works straight from a pick', async ({ page }) => {
  // "WHAT IF I DON'T WANT TO BE ABLE TO LOCK IT?" (owner, 2026-08-22) - the north star's own
  // example of the next producer changing the logic. A recipe OPTION is a structural variant an
  // expert authored (docs/SVG_BEHAVIOUR_PLAN.md §7e): one checkbox adds the arrow from the pick
  // to the reveal, and the structural guard reads the new graph. Nothing else moves.
  await openImportDoor(page, QUIZ_SVG);
  const lock = page.getByTestId('map-svg-option-lock');
  await expect(lock).toBeChecked();
  await lock.uncheck();
  await intoProduction(page, 'Direct reveal quiz', 'Quiz Night');
  await settleDurableWrites(page);
  await page.getByTestId('cue-field-f5-opt-C').click();
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('action-log')).toContainText('Took');
  await page.getByTestId('cue-pick-select-B').click();
  // Legal from the pick, with no lock in between - and the lock is still there for a show that
  // wants it.
  await expect(page.getByRole('button', { name: 'Reveal correct', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: /Lock it in/ })).toBeEnabled();
  await page.getByRole('button', { name: 'Reveal correct', exact: true }).click();
  const air = page.frameLocator('[data-testid="program-stage"] iframe');
  await expect(air.locator('[data-noacg-role~="answer.correct/C"]')).toHaveClass(/imported-design-on/);
});

/** The sample quiz with its Locked in drawing left VISIBLE, as a designer may: its words are then a
 *  text row (field F1), so every later field id would move if a No lock switched that row off. */
function visibleLockQuiz(testInfo: TestInfo): string {
  const file = testInfo.outputPath('quiz-visible-lock.svg');
  const sample = readFileSync(QUIZ_SVG, 'utf8');
  const lockTag = '<g id="Locked_x20_in" data-name="Locked in" display="none">';
  expect(sample).toContain(lockTag);
  writeFileSync(file, sample.replace(lockTag, '<g id="Locked_x20_in" data-name="Locked in">'));
  return file;
}

test('the true no-Lock quiz: no lock control, state or look, and a pick goes straight to the reveal', async ({ page }, testInfo) => {
  // jev-svg-import AC-12. Unticking "Require lock" keeps the lock as an optional beat (the test
  // above). "No lock at all" is a different board: the lock and its hidden-pick seal are not on it,
  // so nothing an operator presses can reach them, and the timed reveal (which starts at the
  // lock) is not offered beside it.
  // The sample hides its lock drawing; this copy leaves it VISIBLE, as a designer may, because a
  // board with no lock must still never show it.
  await openImportDoor(page, visibleLockQuiz(testInfo));
  // The visible lock's own words are a text row like any other. No lock leaves the row alone:
  // switching it off would renumber every field after it, and a saved cue keyed to those ids
  // would read its values into the wrong fields.
  const lockWords = page.getByTestId(`map-svg-row-${await rowLabelled(page, /Locked in/i)}`).locator('input[type="checkbox"]');
  await expect(lockWords).toBeChecked();
  const noLock = page.getByTestId('map-svg-option-noLock');
  const lock = page.getByTestId('map-svg-option-lock');
  const autoReveal = page.getByTestId('map-svg-option-autoReveal');
  await autoReveal.check();
  await noLock.check();
  await expect(lock).toHaveCount(0);
  await expect(autoReveal).toHaveCount(0);
  await expect(page.getByTestId('map-svg-quiz-locked')).toHaveCount(0);
  await expect(lockWords).toBeChecked();
  // Unticked, the board is exactly what it was: lock required, the timed reveal on, the Locked in
  // layer still picked.
  await noLock.uncheck();
  await expect(lock).toBeChecked();
  await expect(autoReveal).toBeChecked();
  await expect(page.getByTestId('map-svg-quiz-locked').locator('option:checked')).toContainText('Locked in');
  await expect(lockWords).toBeChecked();
  await noLock.check();
  await intoProduction(page, 'No lock quiz', 'Quiz Night');
  await settleDurableWrites(page);

  const actions = page.getByTestId('cue-actions');
  await expect(actions).toContainText('Select answer');
  await expect(actions).toContainText('Reveal correct');
  await expect(actions).not.toContainText('Lock it in');
  await expect(actions).not.toContainText('Reveal choice');

  // Field identity holds: the lock's words keep their field (f1), so the answer key is f6, exactly
  // as on the same artwork with a lock.
  await expect(page.getByText(/^F1 · Locked in$/i)).toHaveCount(1);
  await page.getByTestId('cue-field-f6-opt-C').click();
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('action-log')).toContainText('Took');
  const air = page.frameLocator('[data-testid="program-stage"] iframe');
  const look = (token: string) => air.locator(`[data-noacg-role~="${token}"]`);

  // The drawn lock is a moment this board never reaches: hidden from the start.
  await expect(look('locked')).toHaveCount(1);
  await expect(look('locked')).toBeHidden();

  // The pick moves freely until the reveal.
  await page.getByTestId('cue-pick-select-B').click();
  await expect(look('answer.selected/B')).toHaveClass(/imported-design-on/);
  await page.getByTestId('cue-pick-select-D').click();
  await expect(look('answer.selected/D')).toHaveClass(/imported-design-on/);
  await expect(look('answer.selected/B')).not.toHaveClass(/imported-design-on/);

  await page.getByRole('button', { name: 'Reveal correct', exact: true }).click();
  await expect(look('answer.correct/C')).toHaveClass(/imported-design-on/);
  for (const row of ['A', 'B', 'D']) await expect(look(`answer.wrong/${row}`)).toHaveClass(/imported-design-on/);
  await expect(look('locked')).toBeHidden();

  // Next leaves a pick too, with no lock to press first: Continue on a playout server gets past it.
  await page.getByTestId('verb-out').click();
  await expect(page.getByTestId('live-cue-chip')).toContainText('nothing on air');
  await page.getByTestId('verb-take').click();
  await page.getByTestId('cue-pick-select-A').click();
  await expect(look('answer.selected/A')).toHaveClass(/imported-design-on/);
  await expect(look('answer.correct/C')).not.toHaveClass(/imported-design-on/);
  await page.getByTestId('verb-next').click();
  await expect(look('answer.correct/C')).toHaveClass(/imported-design-on/);
  await expect(look('answer.wrong/A')).toHaveClass(/imported-design-on/);

  // And Reveal correct works straight from the question, with no pick at all.
  await page.getByTestId('verb-out').click();
  await expect(page.getByTestId('live-cue-chip')).toContainText('nothing on air');
  await page.getByTestId('verb-take').click();
  await expect(look('answer.correct/C')).not.toHaveClass(/imported-design-on/);
  await page.getByRole('button', { name: 'Reveal correct', exact: true }).click();
  await expect(look('answer.correct/C')).toHaveClass(/imported-design-on/);
});

/** The quiz board on air, read the way the audience sees it, and the operator's state chip. */
function quizBoard(page: Page) {
  const air = page.frameLocator('[data-testid="program-stage"] iframe');
  const look = (token: string) => air.locator(`[data-noacg-role~="${token}"]`);
  const chip = page.getByTestId('machine-state-chip');
  const lit = air.locator('.imported-design-look.imported-design-on');
  const ON = /imported-design-on/;
  /** THE RESET (#2181): the visual reset takes the board back to its first step, the question,
   *  still on air and with nothing lit (the data stays as the cue holds it); Re-take then plays
   *  the question again, clean. */
  const reset = async () => {
    await page.getByTestId('cue-actions-reset').click();
    await expect(chip).toHaveText('Question');
    await expect(lit).toHaveCount(0);
    await page.getByTestId('verb-retake').click();
    await expect(chip).toHaveText('Question');
    await expect(lit).toHaveCount(0);
  };
  return { look, chip, lit, ON, reset };
}

test('the standard quiz qualified: a hidden pick, reselection, the timer from the lock, right and wrong, replay, and reset from every state', async ({ page }) => {
  // jev-svg-import row 15 (AC-12). The board every saved quiz already is, with the timed reveal on:
  // the no-Lock variant must leave all of this exactly as it was (scripts/quiz-no-lock.test.mjs pins
  // the bytes; this walks the behaviour on air). About 13 s of it are waits that must see nothing.
  test.setTimeout(100_000);
  await openImportDoor(page, QUIZ_SVG);
  await page.getByTestId('map-svg-option-autoReveal').check();
  await intoProduction(page, 'Timed quiz', 'Quiz Night');
  await settleDurableWrites(page);
  const { look, chip, lit, ON, reset } = quizBoard(page);
  const select = (row: string) => page.getByTestId(`cue-pick-select-${row}`);
  const lockIn = page.getByRole('button', { name: /Lock it in/ });
  const revealChoice = page.getByRole('button', { name: /Reveal choice/ });
  const revealCorrect = page.getByRole('button', { name: 'Reveal correct', exact: true });

  // THE HIDDEN PICK: the key and the contestant's answer are set as data, and nothing paints.
  await page.getByTestId('cue-field-f5-opt-C').click();
  await page.getByTestId('cue-advanced-toggle').click();
  await page.getByTestId('cue-field-f6-opt-B').click();
  await page.getByTestId('verb-take').click();
  await expect(chip).toHaveText('Question', { timeout: 20_000 });
  await expect(lit).toHaveCount(0);
  await reset();

  // Sealed: locked straight from the question, the answer still hidden. Reset leaves it.
  await lockIn.click();
  await expect(chip).toHaveText('Locked, choice hidden');
  await expect(look('locked')).toHaveClass(ON);
  await expect(look('answer.selected/B')).not.toHaveClass(ON);
  await reset();
  await lockIn.click();
  await expect(chip).toHaveText('Locked, choice hidden');
  // A sealed answer cannot be changed, only revealed.
  await expect(select('A')).toBeDisabled();
  // The timer starts at the lock with the pick showing, never at the seal: past five seconds the
  // seal still holds. (A wait is the assertion here: nothing may happen.)
  await page.waitForTimeout(6_500);
  await expect(chip).toHaveText('Locked, choice hidden');

  // Reveal choice shows the pick and STARTS the timer: the board reveals itself about five
  // seconds after that press, not before.
  await revealChoice.click();
  const lockedAt = Date.now();
  await expect(chip).toHaveText('Locked in');
  await expect(look('answer.selected/B')).toHaveClass(ON);
  await expect(chip).not.toHaveText('Locked in', { timeout: 15_000 });
  // Bounded on both sides: the chip is re-read once a second, so the reveal reads a little late,
  // never early (a two-second timer read 3.3 s here). The exact five is pinned by
  // scripts/quiz-no-lock.test.mjs.
  const waited = Date.now() - lockedAt;
  expect(waited, 'the reveal waited for the five-second timer').toBeGreaterThanOrEqual(4_500);
  expect(waited, 'the reveal came with the five-second timer, not long after').toBeLessThanOrEqual(9_000);
  // A WRONG pick: B was picked, C is the key.
  await expect(look('answer.correct/C')).toHaveClass(ON);
  for (const row of ['A', 'B', 'D']) await expect(look(`answer.wrong/${row}`)).toHaveClass(ON);
  await expect(look('answer.correct/B')).not.toHaveClass(ON);
  // AN INVALID REVEAL: once revealed, nothing reveals, locks or picks again.
  for (const button of [revealCorrect, lockIn, revealChoice, select('A')]) await expect(button).toBeDisabled();
  await reset();

  // RESELECTION: the pick moves freely until the lock, and Reveal choice belongs to the seal.
  await select('B').click();
  await expect(look('answer.selected/B')).toHaveClass(ON);
  await select('D').click();
  await expect(look('answer.selected/D')).toHaveClass(ON);
  await expect(look('answer.selected/B')).not.toHaveClass(ON);
  await expect(revealChoice).toBeDisabled();
  await reset();

  // Reset from the lock stops its timer: the board stays on the question past five seconds.
  await select('C').click();
  await lockIn.click();
  await expect(chip).toHaveText('Locked in');
  await reset();
  await page.waitForTimeout(6_500);
  await expect(chip).toHaveText('Question');
  await expect(lit).toHaveCount(0);

  // A RIGHT pick, revealed by the operator before the timer: C picked and C the key.
  await select('C').click();
  await lockIn.click();
  await expect(chip).toHaveText('Locked in');
  await revealCorrect.click();
  await expect(look('answer.correct/C')).toHaveClass(ON);
  for (const row of ['A', 'B', 'D']) await expect(look(`answer.wrong/${row}`)).toHaveClass(ON);
  await expect(look('answer.wrong/C')).not.toHaveClass(ON);
  await reset();

  // REPLAY: Out and Take again starts from a clean question, with the key the cue still holds.
  await page.getByTestId('verb-out').click();
  await expect(page.getByTestId('live-cue-chip')).toContainText('nothing on air');
  await page.getByTestId('verb-take').click();
  await expect(chip).toHaveText('Question', { timeout: 20_000 });
  await expect(lit).toHaveCount(0);
  await select('A').click();
  await lockIn.click();
  await revealCorrect.click();
  await expect(look('answer.correct/C')).toHaveClass(ON);
  await expect(look('answer.wrong/A')).toHaveClass(ON);
  await reset();
});

test('a second author reopens a saved quiz in a fresh browser, makes it a true no-Lock quiz, and runs Select, Reveal and Reset', async ({ page, browser }, testInfo) => {
  // jev-svg-import AC-22. A task rehearsal, not a novice-user study. The second author is a fresh
  // browser context holding only what the first author saved. The saved graphic keeps no wizard
  // draft, so reopening it to change its behaviour is the normal Import road: the same artwork
  // dropped again and finished under the same name into the same production, which saves over
  // the graphic and keeps its cues.
  test.setTimeout(100_000);
  // The sample with its lock drawing visible, so its words are a text row: a No lock that moved
  // a field id would read the saved key into the wrong field (row 14).
  const art = visibleLockQuiz(testInfo);

  /** The saved graphic as data: its fields, every drawn element's styling and role stamp, and
   *  what each animation step moves. */
  const saved = (p: Page) =>
    p.evaluate(async () => {
      const { loadGraphics } = await __noacgImport('/src/model/library.ts');
      const { parseAnimData } = await __noacgImport('/src/blocks/animData.ts');
      const named = loadGraphics().filter((d) => d.name === 'Olympics quiz');
      if (named.length !== 1) return { count: named.length, fields: null, drawn: null, motion: null };
      const g = named[0];
      const doc = new DOMParser().parseFromString(g.template.html, 'text/html');
      const ATTRS = ['fill', 'font-family', 'font-size', 'font-weight', 'style', 'transform', 'x', 'y', 'class', 'display', 'data-noacg-role', 'data-noacg-el'];
      const drawn = [...doc.querySelectorAll('svg [id], svg [data-noacg-role], svg [data-noacg-el]')].map((el) =>
        [el.tagName, el.id, ...ATTRS.map((a) => `${a}=${el.getAttribute(a) ?? ''}`)].join(' '),
      );
      const anim = parseAnimData(g.template.js ?? '');
      return {
        count: 1,
        fields: g.template.fields.map((f) => `${f.field} ${f.ftype} ${f.title}`),
        drawn,
        motion: anim?.steps.map((s) => `${s.name}: ${Object.keys(s.layers ?? {}).sort().join(' ')}`) ?? null,
      };
    });

  // THE FIRST AUTHOR: a standard quiz, its key set to C in the cue.
  await openImportDoor(page, art);
  await intoProduction(page, 'Olympics quiz', 'Quiz Night');
  await page.getByTestId('cue-field-f6-opt-C').click();
  // The cue saves once typing pauses; the second author must find the key on the record.
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const { loadShows } = await __noacgImport('/src/model/shows.ts');
        return loadShows().find((s) => s.name === 'Quiz Night')?.cues?.[0]?.values.f6 ?? null;
      }),
    )
    .toBe('C');
  await settleDurableWrites(page);
  const before = await saved(page);
  expect(before.count).toBe(1);
  // f0-f5 are the artwork's text (the lock's words are F1), so the answer key is f6.
  expect(before.fields).toContain('f6 dropdown Correct answer');
  expect(before.drawn?.length).toBeGreaterThan(10);
  expect(before.drawn?.some((line) => line.includes('data-noacg-role=locked'))).toBe(true);
  expect(before.motion?.length).toBeGreaterThan(0);
  const where = page.url();
  const storage = await page.context().storageState({ indexedDB: true });

  // THE SECOND AUTHOR, in a fresh context.
  const second = await browser.newContext({ storageState: storage });
  await installDoor(second);
  const p2 = await second.newPage();
  await p2.goto(where);
  await expect(p2.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });
  await awaitDurableReady(p2);
  // The saved quiz is the standard one, lock and all.
  await expect(p2.getByTestId('cue-actions')).toContainText('Lock it in');
  await expect(p2.getByTestId('cue-field-f6-opt-C')).toHaveAttribute('aria-pressed', 'true');

  // Reopen it through Import, choose the true no-Lock profile, and save over it.
  await dropSvg(p2, art);
  await p2.getByTestId('map-svg-option-noLock').check();
  await expect(p2.getByTestId('map-svg-option-lock')).toHaveCount(0);
  await expect(p2.getByTestId('map-svg-option-autoReveal')).toHaveCount(0);
  // Finish says, calmly, which actions the saved quiz answered and this version will not
  // (#1987 point 4); it saves over the graphic all the same.
  const next = p2.locator('.wz-modal').getByRole('button', { name: 'Next' });
  await next.click(); // Animation
  await expect(p2.getByTestId('wz-stepcount')).toContainText('4');
  await next.click(); // Finish
  await expect(p2.getByTestId('wz-stepcount')).toContainText('5');
  await p2.getByTestId('wz-finish-name').fill('Olympics quiz');
  // Mutation: deleting the line in FinishStep fails here.
  await expect(p2.getByTestId('wz-finish-reimport-events')).toContainText('No longer answers: ');
  await expect(p2.getByTestId('wz-finish-reimport-events')).toContainText('Lock it in');
  await expect(p2.getByTestId('wz-finish-reimport')).toHaveCount(0);
  const pick = p2.getByTestId('wz-finish-production');
  await pick.selectOption((await pick.locator('option', { hasText: 'Quiz Night' }).getAttribute('value'))!);
  await addToProductionFromFinish(p2);
  await expect(p2.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });
  await settleDurableWrites(p2);

  // ONE graphic, same fields, same styling, same animation targets: only its behaviour changed.
  const after = await saved(p2);
  expect(after.count, 'the save went over the graphic, not beside it').toBe(1);
  expect(after.fields).toEqual(before.fields);
  expect(after.drawn).toEqual(before.drawn);
  expect(after.motion).toEqual(before.motion);

  // The cue kept its key in the same field, and the lock is gone from its controls.
  const actions = p2.getByTestId('cue-actions');
  await expect(actions).toContainText('Select answer');
  await expect(actions).toContainText('Reveal correct');
  await expect(actions).not.toContainText('Lock it in');
  await expect(actions).not.toContainText('Reveal choice');
  await expect(p2.getByTestId('cue-field-f6-opt-C')).toHaveAttribute('aria-pressed', 'true');

  // SELECT → REVEAL → RESET, through the cue, and reset from every state this board can reach.
  const { look, chip, ON, reset } = quizBoard(p2);
  const revealCorrect = p2.getByRole('button', { name: 'Reveal correct', exact: true });
  await p2.getByTestId('verb-take').click();
  await expect(chip).toHaveText('Question', { timeout: 20_000 });
  // The board on air has no lock state at all, not merely no button for one.
  const states = await p2.frameLocator('[data-testid="program-stage"] iframe').locator('body').evaluate(() =>
    (window as unknown as { NOACG_ANIM: { machine: { groups: { states: { id: string; name?: string }[] }[] } } }).NOACG_ANIM.machine.groups.flatMap((g) => g.states.map((st) => st.name ?? st.id)),
  );
  expect(states.join(' / ')).not.toContain('Locked');
  await reset();
  await p2.getByTestId('cue-pick-select-B').click();
  await expect(chip).toHaveText('Answer selected');
  await expect(look('answer.selected/B')).toHaveClass(ON);
  await reset();
  await p2.getByTestId('cue-pick-select-B').click();
  await revealCorrect.click();
  await expect(look('answer.correct/C')).toHaveClass(ON);
  for (const row of ['A', 'B', 'D']) await expect(look(`answer.wrong/${row}`)).toHaveClass(ON);
  await expect(look('locked')).toBeHidden();
  // AN INVALID REVEAL: revealed once, Reveal correct and the pick are greyed.
  await expect(revealCorrect).toBeDisabled();
  await expect(p2.getByTestId('cue-pick-select-A')).toBeDisabled();
  await reset();
  await second.close();
});

test('a meter: the bar the designer drew fills toward the target as the figure goes up', async ({ page }, testInfo) => {
  // THE SURVEY'S "progress bar toward a target" (docs/BEHAVIOUR_SURVEY.md §3) on artwork somebody
  // drew: a bar at its full length and two owned figures, no machine at all - a meter changes
  // because its DATA changes. The recipe is held generically by the wizard (kind 'recipe'), which
  // is the shape every rowless recipe after it takes.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080">
  <rect x="0" y="900" width="1920" height="180" fill="#111"/>
  <text id="Title" data-name="Title" x="120" y="960" font-family="Arial" font-size="40" fill="#fff">Raised so far</text>
  <rect id="Track" data-name="Track" x="120" y="1000" width="1000" height="30" fill="#333"/>
  <rect id="Progress_x20_bar" data-name="Progress bar" x="120" y="1000" width="1000" height="30" fill="#2a6"/>
  <text id="Percent" data-name="Percent" x="1160" y="1024" font-family="Arial" font-size="28" fill="#fff">0%</text>
</svg>`;
  const file = testInfo.outputPath('meter.svg');
  writeFileSync(file, svg);
  await openImportDoor(page, file);
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('meter');
  await expect(page.getByTestId('map-svg-recipe-bar').locator('option:checked')).toHaveText('Progress bar');
  await intoProduction(page, 'Fundraiser meter', 'Telethon');
  await settleDurableWrites(page);

  // The two figures are ± steppers with nothing declared; the percent layer is the vote's, and is
  // no longer a field the operator types.
  const live = page.getByTestId('live-block');
  await expect(live).toContainText('Current');
  await expect(live).toContainText('Target');
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('action-log')).toContainText('Took');
  const air = page.frameLocator('[data-testid="program-stage"] iframe');
  const width = async () => Math.round(Number(await air.locator('[data-noacg-role~="bar"]').getAttribute('width')));
  await expect.poll(width).toBe(0);
  await page.getByTestId('cue-field-f1').fill('25');
  await page.getByTestId('verb-update').click();
  await expect.poll(width, { timeout: 10_000 }).toBe(250);
  await expect(air.locator('[data-noacg-role~="percent"]')).toHaveText('25%');
  await page.getByTestId('cue-field-f2').fill('50');
  await page.getByTestId('verb-update').click();
  await expect.poll(width, { timeout: 10_000 }).toBe(500);
  await expect(air.locator('[data-noacg-role~="percent"]')).toHaveText('50%');
});

test('an alert takes itself off air after its hold', async ({ page }) => {
  // The owner's alert story ("plays, holds briefly, self-outs") as one timer arrow from the
  // entrance to the exit on artwork somebody drew - the catalog transition's own shape, chosen
  // from the picker on a graphic whose names propose nothing.
  await openImportDoor(page, SCOREBUG_SVG);
  await page.getByTestId('map-svg-behaviour-kind').selectOption('alert');
  await expect(page.getByTestId('map-svg-behaviour')).toContainText('takes itself off');
  await intoProduction(page, 'Goal flash', 'Match');
  await settleDurableWrites(page);
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('action-log')).toContainText('Took');
  const air = page.frameLocator('[data-testid="program-stage"] iframe');
  await expect(air.locator('.imported-design')).not.toHaveCSS('opacity', '0');
  // Eight seconds of hold, then the exit plays with nobody pressing anything.
  await expect(air.locator('.imported-design')).toHaveCSS('opacity', '0', { timeout: 20_000 });
});

test('imported vote board: a circle named Ring is proposed as the ring the shares are painted into', async ({ page }) => {
  // Issue #2344, option B: one drawn circle, named `Ring`, arrives picked, beside the bars whose
  // colours its arcs take. The painting itself is scripts/vote-board-ring.test.mjs.
  await openImportDoor(page, fileURLToPath(new URL('./fixtures/vote-ring.svg', import.meta.url)));
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('poll');
  await expect(page.getByTestId('map-svg-poll-ring').locator('option:checked')).toHaveText('Ring');
  await expect(page.getByTestId('map-svg-poll-bar-0').locator('option:checked')).toHaveText('Bar 1');
});

test('imported vote board: a real audience round moves the bars the designer drew', async ({ page }) => {
  // THE JOIN (docs/GRAPHIC_BEHAVIOUR_PLAN.md §12). Every piece under this shipped separately —
  // the audience plane counts votes (Phase 6), the catalog has a live-vote arc, the importer
  // binds behaviour to artwork — and the one thing that did not exist was the join between them,
  // so a poll only worked on a board WE drew. What is pinned here is that join, end to end.
  test.slow(); // the import, a production, a second tab for the audience workspace, and a take
  await openImportDoor(page, VOTE_SVG);

  // THE PROPOSAL, as for the quiz: a designer who named layers the obvious way opens this step
  // with every picker filled. It is an accelerator — each of these is a select they can change,
  // and a file naming nothing proposes nothing.
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('poll');
  await expect(page.getByTestId('map-svg-poll-count')).toHaveValue('3');
  for (const at of [0, 1, 2]) {
    const n = at + 1;
    await expect(page.getByTestId(`map-svg-poll-label-${at}`).locator('option:checked')).toHaveText(`Option ${n}`);
    await expect(page.getByTestId(`map-svg-poll-bar-${at}`).locator('option:checked')).toHaveText(`Bar ${n}`);
    await expect(page.getByTestId(`map-svg-poll-value-${at}`).locator('option:checked')).toHaveText(`Percent ${n}`);
    // The winner marks are switched off in the file, which is how a reader tells a moment from
    // base artwork in a list of groups.
    await expect(page.getByTestId(`map-svg-poll-winner-${at}`).locator('option:checked')).toHaveText(
      `Winner ${n} (hidden)`,
    );
  }
  await expect(page.getByTestId('map-svg-poll-badge').locator('option:checked')).toHaveText('Vote badge');
  await expect(page.getByTestId('map-svg-poll-total').locator('option:checked')).toHaveText('Total votes');
  // This board draws no ring, so its Ring picker stays empty (#2344).
  await expect(page.getByTestId('map-svg-poll-ring')).toHaveValue('');

  // A LAYER THE VOTE DRIVES STOPS BEING A FIELD, and the step says so ON THE ROW rather than
  // letting the reader discover a field missing from the control page. Two writers on one node is
  // a graphic whose operator watches their own typing be overwritten.
  await expect(page.getByTestId('map-svg-poll-driven')).toContainText('8 of the layers');

  // …AND THE ROW OFFERS NO BOX TO TYPE IN (owner walk, 2026-09-03). He selected a percentage,
  // watched it highlight in the preview, typed, and nothing happened - because the layer is
  // dropped from the field list, so the name and the sample he typed reached nothing at all. A
  // control that cannot change the graphic in front of you must not be offered.
  const percent = await rowLabelled(page, /Percent 1/);
  await expect(page.getByTestId(`map-svg-sample-${percent}`)).toHaveCount(0);
  await expect(page.getByTestId(`map-svg-title-${percent}`)).toHaveCount(0);
  await expect(page.getByTestId(`map-svg-driven-${percent}`)).toContainText('filled by the vote');

  // …AND ITS TICK CANNOT TAKE THE LAYER OFF THE ARTWORK. Unticking with "remove" stamps the class
  // that hides a layer while the vote goes on writing into it, so the counts land inside
  // something nobody can see and no gap reports it - and with the two text boxes gone from this
  // row, the tick is the only control left on it. The picker below is the honest way out.
  await expect(page.locator(`[data-testid="map-svg-row-${percent}"] input[type="checkbox"]`)).toBeDisabled();
  await expect(
    page.locator(`[data-testid="map-svg-row-${await rowLabelled(page, /Badge text/)}"] input[type="checkbox"]`),
  ).toBeEnabled();

  // The badge text is NOT driven - the designer's own words on the pill, which an operator may
  // well retype - so its boxes are exactly where they were.
  const badge = await rowLabelled(page, /Badge text/);
  await expect(page.getByTestId(`map-svg-sample-${badge}`)).toHaveValue('VOTE NOW');
  await expect(page.getByTestId('map-svg-fields')).toContainText('1 of 9');

  await shot(page, '10-vote-mapping');
  await intoProduction(page, 'Members vote', 'Club AGM');
  await settleDurableWrites(page);

  // THE BUTTONS ARE THE CATALOG LIVE VOTE'S, compiled from the arc this board carries — and the
  // catalog's automatic 20-second window is deliberately NOT one of its arrows here, because a
  // real audience votes over minutes and an arrow nobody drew must not close the vote under the
  // operator.
  const actions = page.getByTestId('cue-actions');
  await expect(actions).toContainText('Close voting');
  await expect(actions).toContainText('Show result');
  await expect(actions).toContainText('Call the winner');

  // ── The vote itself, from the audience workspace ────────────────────────────────────────────
  const audience = await openWorkspace(page, 'audience');
  await addQuestion(audience, 'choice', 'Which way should the club vote?', ['Keep the crest', 'New crest', 'Put it to members']);
  await goLive(audience, 'Which way should the club vote?');

  // Votes arrive. The simulator is the LOCAL provider's, present exactly where simulating is
  // meaningful — which is what lets this whole walk run with no backend.
  await audience.getByTestId('audience-simulate-votes').click();
  await expect(audience.getByTestId('audience-tally-0')).toHaveText('2', { timeout: 10_000 });

  // THE PERCENTAGES WAIT FOR SHOW RESULT UNLESS THIS PRODUCTION SAYS OTHERWISE — off, and the
  // checkbox that turns it on (owner ruling, 2026-08-30: *"Usually people will use it just to
  // show the results… we should give that possibility to those who want it"*). OFF BY DEFAULT IS
  // AS MUCH THE CONTRACT AS ON-BY-CHOICE, so it is asserted before anything is ticked.
  await expect(audience.getByTestId('audience-live-figures')).not.toBeChecked();

  // STAGING WRITES A CUE AND STOPS. That is the structural half of "nothing viewer-written airs
  // without an operator": the counts are ordinary field values on an ordinary cue, and the board
  // this one found is the imported one — matched by the field TITLES the behaviour owns.
  await addResults(audience, 'Members vote');
  await expect(audience.getByTestId('audience-note')).toContainText('Take it');
  const staged = await audience.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const cue = loadShows()[0].cues?.find((c) => c.label.startsWith('Vote —'));
    return cue ? cue.values : null;
  });
  expect(Object.values(staged ?? {})).toContain('Keep the crest | 2\nNew crest | 1\nPut it to members | 1');
  // …and the live-figures field is written on EVERY stage, not only when it is on: a production
  // that unticks the box mid-round has to be able to take the percentages back off air, which a
  // value written in one direction only cannot say. Empty is the board's own default.
  expect(staged?.f5).toBe('');
  await settleDurableWrites(audience);

  // Back on the rundown — the cue was written from the other tab, so this one re-reads it.
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });
  await page.locator('.pd-cue', { hasText: 'Vote —' }).getByTestId('select-cue').click();
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('action-log')).toContainText('Took');

  const air = page.frameLocator('[data-testid="program-stage"] iframe');

  // THE ROUND'S OWN WORDING IS ON THE DESIGNER'S LAYERS. Nothing was typed into a field for this:
  // the options came from the round, through the wire, into the layers the pickers named.
  await expect(air.locator('[data-noacg-role~="option/1"]')).toHaveText('Keep the crest');
  await expect(air.locator('[data-noacg-role~="option/3"]')).toHaveText('Put it to members');
  await expect(air.locator('[data-noacg-role~="question"]')).toHaveText('Which way should the club vote?');

  // …AND THE BAR MOVED, WITHOUT A TRANSITION. Data never causes a state change, so the growth
  // happens inside the state the board is already in: 2 of 4 votes is half the length the
  // designer drew, and the drawn length is what 100% means on this board.
  await expect
    .poll(async () => Math.round(Number(await air.locator('[data-noacg-role~="bar/1"]').getAttribute('width'))), { timeout: 10_000 })
    .toBe(500);
  await expect
    .poll(async () => Math.round(Number(await air.locator('[data-noacg-role~="bar/2"]').getAttribute('width'))))
    .toBe(250);

  // The badge is up because the vote is open, and the figures are NOT — they are the result's
  // beat, exactly as on a catalog vote board.
  await expect(air.locator('[data-noacg-role~="badge"]')).toHaveClass(/imported-design-on/);
  await expect(air.locator('[data-noacg-role~="percent/1"]')).not.toHaveClass(/imported-design-on/);
  await shot(page, '11-vote-open');

  // ── THE BADGE FILLS ITS PILL, AND NO LENGTH CAN STRAND IT (owner walk, 2026-09-03) ──────────
  //
  // *"I made it even longer and updated it, the whole badge disappeared. Now I made the badge
  // text shorter, and it doesn't reappear, so I broke the graphic now."* What he was watching is
  // the sideways room a CENTRED line gets: both gaps beside a centred word are half the leftover
  // by construction, so mirroring them handed this line back its own 142 units inside a 260-unit
  // pill. One extra word cost it a quarter of its size; two floored it at 55% and squeezed it
  // into the same 142 units, which on air is a smear rather than a badge (svg.ts, svgAlignOf).
  //
  // Driven from the CUE EDITOR because that is where he typed, and read off the PROGRAM stage
  // because that is what aired. The badge text is the one artwork layer the vote does not write.
  const badgeText = page.getByTestId('cue-field-f0');
  const badgeSize = async () =>
    Number(await air.locator('#f0').evaluate((el) => parseFloat(getComputedStyle(el).fontSize)));

  // The baseline is TYPED rather than inherited: this cue was written by the audience round, which
  // fills the vote's own five fields and says nothing about the badge, so what f0 holds here is
  // whatever that path left. Sending the drawn words makes the size below the design's own.
  await badgeText.fill('VOTE NOW');
  await page.getByTestId('verb-update').click();
  await expect(air.locator('#f0')).toHaveText('VOTE NOW');
  const drawnSize = await badgeSize();
  expect(drawnSize).toBeGreaterThan(0);

  // A longer phrase the pill genuinely holds keeps the size the designer chose.
  await badgeText.fill('PLEASE VOTE');
  await page.getByTestId('verb-update').click();
  await expect(air.locator('#f0')).toHaveText('PLEASE VOTE');
  expect(await badgeSize()).toBe(drawnSize);

  // Past what the pill can hold, every rung below is exactly where it was: it floors, it is
  // squeezed INTO the pill rather than painted over the artwork, it is reported to the operator,
  // and the badge itself is still on air. Hiding a layer is not one of the ladder's rungs.
  await badgeText.fill('PLEASE CAST YOUR VOTE RIGHT NOW EVERYBODY IN THIS ROOM');
  await page.getByTestId('verb-update').click();
  await expect(page.getByTestId('cue-overflow')).toContainText('too long for the design');
  await expect(air.locator('[data-noacg-role~="badge"]')).toHaveClass(/imported-design-on/);
  await expect(air.locator('#f0')).toBeVisible();

  // AND IT COMES BACK. The one thing that made this destructive rather than merely ugly is that
  // he could see no way out of it short of re-importing the file.
  await badgeText.fill('VOTE NOW');
  await page.getByTestId('verb-update').click();
  await expect(page.getByTestId('cue-overflow')).toHaveCount(0);
  await expect(air.locator('#f0')).toHaveText('VOTE NOW');
  await expect(air.locator('[data-noacg-role~="badge"]')).toHaveClass(/imported-design-on/);
  expect(await badgeSize()).toBe(drawnSize);

  // EVERYTHING A FOREIGN CONTROLLER NEEDS IS IN A FIELD. Over the OGraf Server API a graphic's
  // action responses carry a step and a status string and nothing of the graphic's own state, so
  // machine state does not cross that boundary and fields are the only thing that does
  // (docs/OGRAF_STATE_IN_FIELDS.md). The counts ride the Options field; whether the vote is still
  // running rides a field of its OWN. Editing that ONE FIELD closes the board's VOTE NOW badge,
  // with no event dispatched.
  // Update, not Take: typing into a live cue edits the draft, and the operator sends it. That is
  // the ordinary field road, which is the point — nothing about this is a poll mechanism.
  const count = page.getByTestId('cue-field-f3');
  const status = page.getByTestId('cue-field-f4');
  // While the audience round runs, its counts follow the vote and are not the operator's to type
  // (#3423). The round ends here, so the fields below are the cue's own again; the board, still in
  // its voting state, is put back to an open vote by hand, which is the state the checks start from.
  await stopLive(audience, 'Which way should the club vote?');
  await expect(count).toHaveValue('4 votes · voting closed', { timeout: 10_000 });
  await count.fill('4 votes · voting open');
  await status.selectOption({ value: 'open' });
  await page.getByTestId('verb-update').click();
  await expect(count).toHaveValue(/voting open/);
  await expect(status).toHaveValue('open');

  // ── ONE FIELD, ONE FACT ─────────────────────────────────────────────────────────────────────
  //
  // THE COUNT LINE IS COPY A HUMAN READS, AND NOTHING OBEYS ITS WORDING. The status used to ride
  // INSIDE it — the dashboard wrote "4 votes · voting closed" and the graphic's runtime pattern-
  // matched the word back out — so a station writing its own language, or an operator rewording
  // the line while rehearsing, got a board saying VOTE NOW straight through a closed vote, on
  // air, with nothing anywhere reporting the fault (docs/OGRAF_STATE_IN_FIELDS.md R7). Both
  // halves of this pair fail on that shape: the reworded line must not move the badge, and the
  // token must close the vote while the sentence beside it says the opposite in Finnish.
  await count.fill('4 ääntä · äänestys suljettu');
  await page.getByTestId('verb-update').click();
  // The line has to LAND before "the badge did not move" means anything: the badge is already lit,
  // so asserting it alone would pass just as well if the update never reached the renderer at
  // all. The total is the designer's own layer, written from this very field, so waiting on it is
  // what makes the badge assertion below a real one.
  await expect(air.locator('[data-noacg-role~="total"]')).toHaveText('4 ääntä · äänestys suljettu');
  await expect(air.locator('[data-noacg-role~="badge"]')).toHaveClass(/imported-design-on/);

  await status.selectOption({ value: 'closed' });
  await page.getByTestId('verb-update').click();
  await expect(air.locator('[data-noacg-role~="badge"]')).not.toHaveClass(/imported-design-on/);

  // …and it follows the data rather than latching: the machine is still in the voting state, so
  // a controller that puts the vote back on gets its badge back. Pressing Close voting is the
  // sticky one, because that leaves the state.
  await status.selectOption({ value: 'open' });
  await page.getByTestId('verb-update').click();
  await expect(air.locator('[data-noacg-role~="badge"]')).toHaveClass(/imported-design-on/);

  // THE OLD SENTENCE STILL CLOSES A BOARD THAT STATES NOTHING ELSE. A board saved or exported
  // before the status field existed carries only the count line, and a board that suddenly
  // ignored its own status line would be a worse failure than the one above — so an unstated
  // status falls back to reading the line, exactly as it always did.
  await status.selectOption({ value: '' });
  await count.fill('4 votes · voting closed');
  await page.getByTestId('verb-update').click();
  await expect(air.locator('[data-noacg-role~="badge"]')).not.toHaveClass(/imported-design-on/);

  await count.fill('4 votes · voting open');
  await page.getByTestId('verb-update').click();
  await expect(air.locator('[data-noacg-role~="badge"]')).toHaveClass(/imported-design-on/);

  // ── THE FIGURES, LIVE OR HELD ───────────────────────────────────────────────────────────────
  //
  // The owner's ruling of 2026-08-30: most shows put a vote board up to REVEAL a result, so the
  // percentages are the result's beat and the board stays a question until the operator answers
  // it — and a show that wants the numbers moving on air ticks one checkbox. Both directions are
  // pinned, because "off by default" is the half a future change is most likely to lose.
  //
  // It rides a FIELD, exactly like the status above and for the same wire reason: machine state
  // does not cross the OGraf boundary and fields do. So this is an ordinary field update, which
  // is also the point — a data write, firing no transition, with the board still in `voting`.
  const figures = page.getByTestId('cue-field-f5');
  await expect(figures).toHaveValue('');
  await expect(air.locator('[data-noacg-role~="percent/1"]')).not.toHaveClass(/imported-design-on/);
  await figures.selectOption({ value: 'live' });
  await page.getByTestId('verb-update').click();
  await expect(air.locator('[data-noacg-role~="percent/1"]')).toHaveClass(/imported-design-on/);
  await expect(air.locator('[data-noacg-role~="percent/1"]')).toHaveText('50%');
  // The vote is still open and still says so — turning the figures on is not the result.
  await expect(air.locator('[data-noacg-role~="badge"]')).toHaveClass(/imported-design-on/);
  await shot(page, '11b-vote-live-figures');

  // …and it follows the field back off, so a production can change its mind without a reload.
  await figures.selectOption({ value: '' });
  await page.getByTestId('verb-update').click();
  await expect(air.locator('[data-noacg-role~="percent/1"]')).not.toHaveClass(/imported-design-on/);

  // Closing takes the badge and nothing else: a closed vote still shows what came in.
  await page.getByRole('button', { name: /Close voting/ }).click();
  await expect(air.locator('[data-noacg-role~="badge"]')).not.toHaveClass(/imported-design-on/);
  await expect.poll(async () => Math.round(Number(await air.locator('[data-noacg-role~="bar/1"]').getAttribute('width')))).toBe(500);

  await page.getByRole('button', { name: /Show result/ }).click();
  await expect(air.locator('[data-noacg-role~="percent/1"]')).toHaveClass(/imported-design-on/);
  await expect(air.locator('[data-noacg-role~="percent/1"]')).toHaveText('50%');
  await expect(air.locator('[data-noacg-role~="percent/2"]')).toHaveText('25%');
  await shot(page, '12-vote-result');

  // The winner is the designer's own arrow, and only the leader gets it — a tie would get none.
  await page.getByRole('button', { name: /Call the winner/ }).click();
  await expect(air.locator('[data-noacg-role~="winner/1"]')).toHaveClass(/imported-design-on/);
  await expect(air.locator('[data-noacg-role~="winner/2"]')).not.toHaveClass(/imported-design-on/);
  await shot(page, '13-vote-called');

  // ── THE ROUND THAT DOES NOT FIT THE BOARD ───────────────────────────────────────────────────
  //
  // A student draws three rows and the show runs a five-option round. Every figure the board
  // paints is still TRUE — each row's share of the WHOLE vote, which is why three bars visibly
  // fail to fill the board — but the row that WON can be one the designer never drew, and the
  // board used to say nothing about that. It aired as a plausible three-way dead heat on a vote
  // that was a landslide, and the winner mark simply never appeared, with no explanation anywhere.
  //
  // Two things answer it and neither invents artwork. The winner is never called on a row that
  // was not drawn — silence beats a mark on the best of the rows that happened to fit. And the
  // OPERATOR is told, through the channel that already exists for a value the design cannot hold
  // (`noacgTextOverflow()`), naming the field that overflowed: Options.
  //
  // Asserted from the CALLED state on purpose: the winner has already been called on this board,
  // so what is being pinned is the repaint — the same data write that brings the bigger round in
  // is what has to take the now-wrong mark back off.
  await count.fill('13 votes · voting open');
  await page
    .getByTestId('cue-field-f2')
    .fill('Keep the crest | 1\nNew crest | 1\nPut it to members | 1\nAsk the committee | 1\nAbolish the crest | 9');
  await page.getByTestId('verb-update').click();
  await expect(air.locator('[data-noacg-role~="percent/1"]')).toHaveText('7.7%');   // its true share of all 13 votes
  // "Abolish the crest" took 9 of the 13 and is not on this board, so NO row is marked.
  for (const row of [1, 2, 3]) {
    await expect(air.locator(`[data-noacg-role~="winner/${row}"]`)).not.toHaveClass(/imported-design-on/);
  }
  await expect(page.getByTestId('cue-overflow')).toContainText('Options', { timeout: 15_000 });
  await expect(page.getByTestId('cue-overflow')).toContainText('too long for the design');
  await shot(page, '14-vote-overflow');

  // The warning is a REPORT, not a latch: a round that fits again clears it, and the winner —
  // now a row the designer did draw — is marked exactly as before.
  await page.getByTestId('cue-field-f2').fill('Keep the crest | 1\nNew crest | 1\nPut it to members | 9');
  await count.fill('11 votes · voting open');
  await page.getByTestId('verb-update').click();
  await expect(air.locator('[data-noacg-role~="winner/3"]')).toHaveClass(/imported-design-on/);
  await expect(page.getByTestId('cue-overflow')).toBeHidden({ timeout: 15_000 });
});

test('imported countdown: the take starts it, and the operator holds, resumes and resets it', async ({ page }) => {
  // THE FIFTH BEHAVIOUR (docs/GRAPHIC_BEHAVIOUR_PLAN.md §13), and the first one whose paint is
  // driven by NEITHER the machine nor update(): the seconds change on a runtime tick, four times a
  // second, with nothing else happening. So the assertions below reach into the on-air renderer
  // and read the clock itself, not just the classes - a countdown that says the wrong time is the
  // only failure this graphic can really have.
  test.slow(); // the import, a production, a take, and a count that has to be watched go down
  await openImportDoor(page, TIMER_SVG);

  // THE PROPOSAL, as for the other three. A designer who named layers the way
  // docs/SVG_AUTHORING.md section 5b tells them to opens this step with every picker filled.
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('timer');
  await expect(page.getByTestId('map-svg-timer-bar').locator('option:checked')).toHaveText('Timer bar');
  // The three moments are switched off in the file, which is how a reader tells a moment from base
  // artwork in a list of groups.
  await expect(page.getByTestId('map-svg-timer-warning').locator('option:checked')).toHaveText('Warning (hidden)');
  await expect(page.getByTestId('map-svg-timer-paused').locator('option:checked')).toHaveText('Paused (hidden)');
  await expect(page.getByTestId('map-svg-timer-expired').locator('option:checked')).toHaveText('Time up (hidden)');

  // THE CLOCK IS ARMED BY THE PROPOSAL ITSELF (draft.ts `armTimerClock`), and this is the
  // assertion that keeps the two doors honest. The one thing a countdown cannot run without is a
  // layer bound as a COUNTDOWN, and that choice lives in the field list rather than in the
  // behaviour's own pickers - so a proposal that filled in four drawings and left the clock as
  // plain text would open the step on a binding that reports a gap the instant it appears.
  const clock = await rowLabelled(page, /^Clock$/);
  await expect(page.getByTestId(`map-svg-kind-${clock}`)).toHaveValue('countdown');
  await expect(page.getByTestId('map-svg-behaviour-missing')).toHaveCount(0);

  // NOTHING IS TAKEN AWAY FROM THE OPERATOR - the difference from the vote board. The kicker and
  // the note are still theirs to type; the clock layer is the readout, so its own field is the
  // LENGTH in minutes rather than the text (svg.ts), which is why it is a number field.
  await expect(page.getByTestId('map-svg-poll-driven')).toHaveCount(0);
  await expect(page.getByTestId('map-svg-fields')).toContainText('3 of 3');

  await shot(page, '20-timer-mapping');
  await intoProduction(page, 'Question timer', 'Friday Quiz');
  await settleDurableWrites(page);

  // THE BUTTONS ARE THE MACHINE'S: one Start covering both "go again" and "go from the top", a
  // Pause, and a Reset. `docs/BEHAVIOUR_SURVEY.md` is where that trio comes from - ten of the
  // seventeen products it reads ship a timer, and this is what they agree on.
  const actions = page.getByTestId('cue-actions');
  await expect(actions).toContainText('Start');
  await expect(actions).toContainText('Pause');
  await expect(actions).toContainText('Reset');
  await expect(actions).toContainText('+1 min');
  await expect(actions).toContainText('−1 min');

  // …and the LENGTH is an ordinary number field beside them, so an operator can correct it on air
  // with the same stepper every other number gets. That is the whole reason the clock stayed the
  // artwork's own field rather than becoming a behaviour-owned holder.
  await expect(page.getByTestId('live-block')).toContainText('Clock (minutes)');
  // Five minutes, converted from the "5:00" the designer DREW (assets/svgImport clockSampleMinutes)
  // rather than typed by anybody.
  await expect(page.getByTestId(`cue-field-f1`)).toHaveValue('5');

  // ── THE TAKE STARTS THE COUNT ───────────────────────────────────────────────────────────────
  //
  // The owner ruling this behaviour was built to (the retired owner rulings,
  // operator-stories-2026-08-27): "duration set beforehand, starts on TAKE". Read off the RENDERER
  // rather than off the machine, because the clock is the one thing here no state can vouch for.
  const air = page.frameLocator('[data-testid="program-stage"] iframe');
  const readout = air.locator('.imported-design-clock');
  const lit = (role: string) => expect(air.locator(`[data-noacg-role~="${role}"]`)).toHaveClass(/imported-design-on/);
  const dark = (role: string) => expect(air.locator(`[data-noacg-role~="${role}"]`)).not.toHaveClass(/imported-design-on/);

  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('action-log')).toContainText('Took');
  // Nothing is lit on arrival: the entrance is not a verdict, and every drawn state starts hidden.
  await dark('paused');
  await dark('warning');
  await dark('expired');
  // It is COUNTING - the readout has left 5:00 on its own, with no press and no update().
  await expect(readout).not.toHaveText('5:00', { timeout: 4000 });

  // AND THE BAR THE DESIGNER DREW IS DRAINING WITH IT. This is the L4 half - the layer with no
  // separate looks, drawn at its FULL length and interpolated - reaching a second behaviour after
  // the vote board. Read as a real width off the renderer rather than as a class, because a bar
  // is the one drawn layer whose whole meaning is a number: the designer drew it 520 wide, so 520
  // is the whole count and anything less is time spent.
  // POLLED, never sampled once: `renderClock` writes the digits synchronously and only SCHEDULES
  // the bar's tween, which first touches the attribute on the next animation frame - so a single
  // read taken right after the readout assertion can still catch the drawn 520.
  const barWidth = async () => Number(await air.locator('[data-noacg-role~="bar"]').getAttribute('width'));
  await expect.poll(barWidth).toBeLessThan(520);
  const drainedTo = await barWidth();
  await page.waitForTimeout(1200);
  await expect.poll(barWidth).toBeLessThan(drainedTo);
  await shot(page, '21-timer-running');

  // ── PAUSE HOLDS IT, AND THE DESIGNER'S OWN MARK SAYS SO ─────────────────────────────────────
  //
  // The held mark is the one thing here that IS a state: the operator pressed a button. Both
  // halves are read, because either could be right while the other is wrong - the mark could show
  // over a clock still running, or the clock could stop with nothing on screen saying why.
  await page.getByTestId('cue-action-pause').click();
  await lit('paused');
  const heldAt = await readout.textContent();
  await page.waitForTimeout(1500);
  await expect(readout).toHaveText(heldAt ?? '');
  await shot(page, '22-timer-held');

  // Start again from where it was held - NOT from the top. `resumeClock` re-anchors the deadline
  // to the remaining time, which is the whole difference between a pause and a stop.
  await page.getByTestId('cue-action-start').click();
  await dark('paused');
  await expect(readout).not.toHaveText(heldAt ?? '', { timeout: 4000 });

  // ── +1 MIN AND -1 MIN MOVE THE TIME LEFT (#3443) ────────────────────────────────────────────
  //
  // The catalog clocks' own buttons: a press moves the count under way by a minute and never
  // restarts it, so a count at 4:5x reads 5:5x and then 4:5x again, with a second's drift for
  // the tick between the read and the press. -1 min past the end runs it out at 0:00, never below.
  const left = async () => {
    const [m, s] = (await readout.textContent() ?? '').split(':').map(Number);
    return m * 60 + s;
  };
  const moved = async (event: string, by: number) => {
    const before = await left();
    await page.getByTestId(`cue-action-${event}`).click();
    await expect.poll(async () => { const now = await left(); return now >= before + by - 2 && now <= before + by; }).toBe(true);
  };
  // THE BAR MEASURES THE ADJUSTED WHOLE (#3518), as the catalog clocks paint it: after +1 min the
  // count is 6:00 long, so within a few seconds the bar reads the time left against 6:00 rather
  // than holding 520 until the time left drops under the old 5:00, and against 5:00 again after
  // -1 min. Read SETTLED, two reads 300 ms apart that agree: the bar tweens on each repaint, and a
  // width caught mid-tween can pass any number on its way. A few pixels of slack for the tick.
  const barMeasures = async (whole: number) => {
    await expect
      .poll(async () => {
        const first = await barWidth();
        await page.waitForTimeout(300);
        const width = await barWidth();
        const want = (520 * (await left())) / whole;
        return Math.abs(width - first) <= 2 && Math.abs(width - want) <= 4 ? 'matches' : `${width} px, want ${Math.round(want)} of ${whole} s`;
      }, { timeout: 3000 })
      .toBe('matches');
  };
  // The length box moves with each press, so it and the graphic say the same, and ✎ Update, which
  // sends that box, moves nothing more.
  const length = page.getByTestId('cue-field-f1');
  await moved('addMinute', 60);
  await expect(length).toHaveValue('6');
  await barMeasures(360);
  await moved('removeMinute', -60);
  await expect(length).toHaveValue('5');
  await barMeasures(300);
  for (let i = 0; i < 5; i += 1) await page.getByTestId('cue-action-removeMinute').click();
  await expect(readout).toHaveText('0:00');
  await lit('expired');
  await expect(length, 'the length stops at one minute: 0 would read as no length').toHaveValue('1');

  // ── RESET PUTS IT BACK TO THE TOP, AND STOPS IT THERE ───────────────────────────────────────
  //
  // This is why `armed` had to be a third state rather than a second way into `running`: an
  // event's effect is the destination state's calls, so Start and Reset landing in one state would
  // necessarily do the same thing. Held for a second and re-read, because "back at 5:00" would
  // also be true for one frame of a clock that had restarted and was counting down again.
  // The top is the length the box says: one minute after those presses, and five once it is typed.
  await page.getByTestId('cue-action-reset').click();
  await expect(readout).toHaveText('1:00');
  await length.fill('5');
  await page.getByTestId('verb-update').click();
  await expect(readout).toHaveText('5:00');
  await page.waitForTimeout(1500);
  await expect(readout).toHaveText('5:00');
  await dark('paused');
  // The bar is full again, and it is the FULL length the designer drew rather than the length of
  // whatever the last pass left. That is the one thing a remembered measurement can get wrong:
  // re-reading the drawn length after a pass would let a drained bar become the new 100%, so a
  // board that ever ran down could never fill again.
  await expect.poll(barWidth).toBe(520);
  await shot(page, '23-timer-armed');
  // ARMED, a minute press moves the length, and the board shows what Start will count.
  // A length typed and not sent stays off air: the press counts from what the graphic has.
  await length.fill('9');
  await page.getByTestId('cue-action-addMinute').click();
  await expect(readout).toHaveText('6:00');
  await expect(length).toHaveValue('6');
  await page.getByTestId('cue-action-removeMinute').click();
  await page.waitForTimeout(600);
  await expect(readout).toHaveText('5:00');

  // ── THE LAST STRETCH AND THE TIME-UP PLATE ARE DATA, NOT STATES ──────────────────────────────
  //
  // Nothing in the model could enter them honestly: an authored timer edge is a fixed `after`
  // armed when its state is entered, so it could not follow a count the operator pauses or resets.
  // They are painted from the clock's own hook instead, which is this behaviour's one finding.
  // Proved by shortening the count rather than by waiting five minutes: the LENGTH is data, so
  // typing a new one re-arms the clock with no transition firing at all (the 2026-08-29 owner
  // walk, in templates/shared/clock.ts).
  //
  // 0.15 minutes is nine seconds - inside the shipped ten-second warning threshold from its very
  // first tick, which is exactly the case the default was chosen against (timerBehaviour.ts).
  await page.getByTestId('cue-field-f1').fill('0.15');
  await page.getByTestId('verb-update').click();
  await page.getByTestId('cue-action-start').click();
  await lit('warning');
  await dark('expired');
  // AND THE CLOCK IS STILL READABLE THROUGH IT. Found by looking at a frame rather than by an
  // assertion: the first version of this artwork drew the red panel ABOVE the text with its own
  // copy of "5:00" inside it, so every class assertion here passed while the board on air showed a
  // frozen five minutes over a clock counting down underneath. A last-stretch look whose whole
  // job is to make you watch the seconds must not be the thing hiding them
  // (docs/SVG_AUTHORING.md section 5b, "put the words last").
  await expect(readout).toHaveText(/^0:0\d$/);
  await shot(page, '24-timer-warning');

  // …and at zero it HOLDS at 0:00 until it is taken out, which is the second half of the same
  // owner ruling. The plate comes up and the warning goes, because they are one decision made in
  // one place rather than two conditions that could both be true.
  await expect(readout).toHaveText('0:00', { timeout: 15_000 });
  await lit('expired');
  await dark('warning');
  await shot(page, '25-timer-up');

  // …AND AN UNRELATED UPDATE DOES NOT UN-FINISH IT. This is the half the owner ruling is really
  // about ("HOLDS at 0:00 until taken out"), and the shared clock runtime does not hold it alone:
  // reaching zero calls stopClock(), which clears `clockPaused` as well as the interval, so the
  // next clockDataUpdated() takes its "not counting, not paused" branch and re-derives the full
  // length from the field - whatever the operator actually changed. Correcting a caption while the
  // board holds at 0:00 used to put the whole count back on screen with nothing having restarted.
  // The behaviour refuses to repaint that (timerBehaviour.ts `timerRanOut`); the runtime defect
  // itself reaches every catalog countdown and is filed separately.
  await page.getByTestId('cue-field-f2').fill('Kiitos');
  await page.getByTestId('verb-update').click();
  await expect(air.locator('#f2')).toHaveText('Kiitos');
  await lit('expired');
  await expect.poll(barWidth).toBe(0);

  // A NEW LENGTH, though, IS a different count - which is the shared runtime's own intent, read
  // off the total this behaviour is already handed rather than off a second signal.
  await page.getByTestId('cue-field-f1').fill('2');
  await page.getByTestId('verb-update').click();
  await dark('expired');
});

test('imported countdown can wait for Start: the Take shows the full length, Start begins the count, and a new Take waits again (#785)', async ({ page }) => {
  // The owner's walk asked for "a countdown with an optional manual start". The box arms the clock
  // group in `armed`, so the Take lands the board at its full length and nothing counts until the
  // operator presses Start. Read off the renderer, held for over a second, because a clock that
  // restarted would also read 5:00 for one frame.
  await openImportDoor(page, TIMER_SVG);
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('timer');
  const manual = page.getByTestId('map-svg-timer-manual');
  await expect(manual).not.toBeChecked();
  await manual.check();
  await expect(page.getByTestId('map-svg-timer-how')).toContainText('the count starts when you press Start');
  await expect(page.locator('.wz-sec-head', { has: page.getByTestId('map-svg-why-behaviour') })).toContainText('it waits for Start, and you hold it');
  await intoProduction(page, 'Held timer', 'Quiz night');
  await settleDurableWrites(page);

  const air = page.frameLocator('[data-testid="program-stage"] iframe');
  const readout = air.locator('.imported-design-clock');
  const held = async () => {
    await expect(readout).toHaveText('5:00');
    await page.waitForTimeout(1500);
    await expect(readout).toHaveText('5:00');
  };

  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('action-log')).toContainText('Took');
  await held();
  await page.getByTestId('cue-action-start').click();
  await expect(readout).not.toHaveText('5:00', { timeout: 4000 });

  // Out and a new Take: the board waits again rather than carrying the last run's count.
  await page.getByTestId('verb-out').click();
  await expect(page.getByTestId('action-log')).toContainText('Out');
  await page.getByTestId('verb-take').click();
  await held();
  await page.getByTestId('cue-action-start').click();
  await expect(readout).not.toHaveText('5:00', { timeout: 4000 });
});

test('imported countdown: changing your mind puts the clock layer back to plain text', async ({ page }) => {
  // THE ARMING HAS TO BE SYMMETRIC OR IT IS A TRAP, and nothing downstream would catch it: whether
  // a layer ticks is read off the ROW, never off the behaviour (`draftToOptions`, then
  // `countdownIndex` in importedDesign/svg.ts). So a designer who picks Countdown to see what it
  // offers and then changes their mind used to ship a graphic whose clock counted down on air and
  // whose text field had silently become a length in minutes.
  await openImportDoor(page, TIMER_SVG);
  const clock = await rowLabelled(page, /^Clock$/);
  const kind = page.getByTestId(`map-svg-kind-${clock}`);

  // The proposal armed it (draft.ts `armTimerClock`).
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('timer');
  await expect(kind).toHaveValue('countdown');

  // Backing out puts it back, and the step stops claiming a countdown is coming.
  await page.getByTestId('map-svg-behaviour-kind').selectOption('none');
  await expect(kind).toHaveValue('text');
  await expect(page.getByTestId('map-svg-timer-bar')).toHaveCount(0);

  // AN ANSWER THE AUTHOR GAVE THEMSELVES IS NEVER TAKEN AWAY, which is the other half of the rule
  // and the reason the arming leaves a mark rather than being re-derived. Set the row by hand,
  // pick the behaviour, leave it again: their choice is still there.
  await kind.selectOption('countdown');
  await page.getByTestId('map-svg-behaviour-kind').selectOption('timer');
  await expect(kind).toHaveValue('countdown');
  await page.getByTestId('map-svg-behaviour-kind').selectOption('none');
  await expect(kind).toHaveValue('countdown');
});

test('one Clock choice on a new import: it sits beside the score tracker, and a countdown file keeps its Countdown', async ({ page }) => {
  // THE CLOCK IS A PART, NOT A BEHAVIOUR (docs/work-specs/jev-svg-import, rows 7 and 8, AC-8):
  // chosen on the time layer, beside a score tracker, and driven by the match clock
  // (scripts/imported-match-clock.test.mjs runs it). The old Countdown is offered only where the
  // file drew the moments only it paints.
  await openImportDoor(page, fileURLToPath(new URL('./fixtures/jev-svg/dev/score-clock-1.svg', import.meta.url)));
  const kind = page.getByTestId('map-svg-behaviour-kind');
  const clock = page.getByTestId('map-svg-clock-mode');
  await expect(kind.locator('option[value="timer"]')).toHaveCount(0);
  await expect(clock).toHaveCount(1);
  // No clock, counting up, a duration and a target time.
  await expect(clock.locator('option')).toHaveCount(4);
  await expect(clock).toHaveValue('none');
  await kind.selectOption('score');
  await clock.selectOption('duration');
  await expect(clock).toHaveValue('duration');
  await expect(kind).toHaveValue('score');
  await expect(page.getByTestId('map-svg-clock-mode')).toHaveCount(1);
  // A target time asks for its time, date and zone, and says which instant it counts to (row 10).
  await expect(page.getByTestId('map-svg-clock-target')).toHaveCount(0);
  await clock.selectOption('target-time');
  // The first proposal names its instant and leaves the date unchosen, so a time typed alone is its next one.
  await expect(page.getByTestId('map-svg-clock-target-reads')).toBeVisible();
  await expect(page.getByTestId('map-svg-clock-target-date')).toHaveValue('');
  await page.getByTestId('map-svg-clock-target-zone').selectOption('Europe/Helsinki');
  await page.getByTestId('map-svg-clock-target-date').fill('2031-11-14');
  await page.getByTestId('map-svg-clock-target-time').fill('19:00');
  await expect(page.getByTestId('map-svg-clock-target-reads')).toContainText('2031');
  await expect(page.getByTestId('map-svg-clock-target-reads')).toContainText(/19[:.]00|7[:.]00/);

  // A file drawn for the countdown is proposed as one, as before, and offers no Clock.
  await openImportDoor(page, TIMER_SVG);
  await expect(kind).toHaveValue('timer');
  await expect(page.getByTestId('map-svg-clock-mode')).toHaveCount(0);
});

test('the old Countdown kind: gone from a new import, kept where a draft or a saved graphic already runs it', async ({ page }) => {
  // #1876: a new import has ONE clock choice, the Clock. The row-level Countdown is the old engine,
  // offered only where it is already in use (draft.ts `svgCountdownInUse`): a row bound as one,
  // the countdown behaviour or its drawn moments (the TIMER_SVG walks above), or a saved graphic
  // that runs it under the name this walk saves over, so a reimport can bind it again.
  const SCORE_CLOCK = fileURLToPath(new URL('./fixtures/jev-svg/dev/score-clock-1.svg', import.meta.url));
  await openImportDoor(page, SCORE_CLOCK);
  // The time layer reads as a clock (the Clock offers it), and no row offers the old kind.
  await expect(page.getByTestId('map-svg-clock-mode')).toHaveCount(1);
  await expect(page.locator('[data-testid^="map-svg-kind-"]')).toHaveCount(0);

  // A time with hours the Clock cannot show (`svgClockTakes`), so that row keeps the Countdown as
  // its one clock choice rather than having none.
  const HOUR_CLOCK = test.info().outputPath('hour-clock.svg');
  writeFileSync(HOUR_CLOCK, readFileSync(SCORE_CLOCK, 'utf8').replace('>12:08<', '>1:05:00<'));
  await openImportDoor(page, HOUR_CLOCK);
  await expect(page.getByTestId('map-svg-clock-mode')).toHaveCount(0);
  await expect(page.locator('[data-testid^="map-svg-kind-"]')).toHaveCount(1);
  await expect(page.locator('[data-testid^="map-svg-kind-"] option')).toHaveText(['Text', 'Countdown']);

  // A graphic saved before the Clock existed, its time layer bound as the old countdown, under the
  // name this file's drop gives the walk.
  await awaitDurableReady(page);
  const seeded = await page.evaluate(async (markup) => {
    const { importSvgMarkup } = await __noacgImport('/src/assets/svgImport.ts');
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { initialDraft, mergeDraft, buildDraftTemplate } = await __noacgImport('/src/components/wizard/draft.ts');
    const D = await __noacgImport('/src/components/wizard/import/draft.ts');
    const { runsOldCountdown } = await __noacgImport('/src/templates/importedDesign/reimport.ts');
    const { svgSourceRevision } = await __noacgImport('/src/ai/svgInterpretation/contract.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const variant = variantsFor('imported-design').find((v) => v.id === 'svg01')!;
    const patch = D.svgDraftFromImport(importSvgMarkup(markup), { resolution: { width: 1920, height: 1080 }, previous: { name: '', designSvg: null } });
    const row = patch.svgFields!.find((f) => f.clock)!;
    const draft = mergeDraft(initialDraft(), patch);
    const countdown = mergeDraft(draft, { svgFields: draft.svgFields.map((f) => (f.candidateId === row.candidateId ? { ...f, kind: 'countdown' as const } : f)) });
    const clock = mergeDraft(draft, { svgClock: { candidateId: row.candidateId, mode: 'duration', revision: svgSourceRevision(draft.designSvg!.markup) } });
    const old = buildDraftTemplate(variant, countdown);
    const fresh = buildDraftTemplate(variant, clock);
    createGraphic(old, { name: 'Score clock 1' });
    return {
      // The rule on the draft alone: plain is a new import; a countdown row is an existing draft.
      plain: D.svgCountdownInUse(draft, null),
      countdownDraft: D.svgCountdownInUse(countdown, null),
      // A saved graphic is read by what it runs: the old engine, never the Clock's readout.
      savedOld: runsOldCountdown(old),
      savedClock: runsOldCountdown(fresh),
    };
  }, readFileSync(SCORE_CLOCK, 'utf8'));
  expect(seeded).toEqual({ plain: false, countdownDraft: true, savedOld: true, savedClock: false });
  await settleDurableWrites(page);

  // The reimport: the same name, so the row offers the old kind again and binds it.
  await openImportDoor(page, SCORE_CLOCK);
  const time = await rowLabelled(page, /match.?time/i);
  const kind = page.getByTestId(`map-svg-kind-${time}`);
  await expect(kind.locator('option')).toHaveText(['Text', 'Countdown']);
  await kind.selectOption('countdown');
  // One clock engine per graphic: with the old countdown bound, the Clock is not offered.
  await expect(page.getByTestId('map-svg-clock-mode')).toHaveCount(0);
  await page.getByTestId('wz-skip-to-finish').click();
  // Under another name nothing saved runs it, so only this draft's own countdown row keeps the
  // kind. Setting that row back to Text keeps the picker: the reader can change their mind back.
  await page.getByTestId('wz-finish-name').fill('Another clock');
  await page.locator('.wz-rail button').nth(2).click();
  await expect(kind).toHaveValue('countdown');
  await kind.selectOption('text');
  await expect(kind.locator('option')).toHaveText(['Text', 'Countdown']);
  await kind.selectOption('countdown');
  await page.getByTestId('wz-skip-to-finish').click();
  await page.getByTestId('wz-finish-name').fill('Score clock 1');
  await page.getByTestId('wz-finish-export').click();
  await expect(page.getByTestId('export-window')).toBeVisible();
  await settleDurableWrites(page);
  const saved = await page.evaluate(async () => {
    const { loadGraphics } = await __noacgImport('/src/model/library.ts');
    const { runsOldCountdown } = await __noacgImport('/src/templates/importedDesign/reimport.ts');
    return loadGraphics().map((g) => ({ name: g.name, old: runsOldCountdown(g.template), minutes: g.template.fields.some((f) => / \(minutes\)$/.test(f.title)) }));
  });
  // Saved over the earlier graphic, still running the old countdown with its length in minutes.
  expect(saved).toEqual([{ name: 'Score clock 1', old: true, minutes: true }]);
});

test('imported quiz: the behaviour survives the export and runs standalone from a file', async ({ page }, testInfo) => {
  // EXPORT IS WHERE AN IMPORTED GRAPHIC STOPS BEING OURS. Everything above runs inside the app;
  // this asserts the same board works as a folder on a playout machine, with no NoaCG around it.
  // Driven over file:// on purpose — the trap this catches is a reference that silently resolves
  // in the dev server and dangles on disk (docs/VERIFICATION.md).
  await openImportDoor(page, QUIZ_SVG);
  await finishIntoNewEditor(page);

  await openExportWindow(page);
  await page.locator('.issue', { hasText: 'CasparCG export' }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Validate & download/ }).click(),
  ]);
  const zip = await JSZip.loadAsync(readFileSync(await download.path()));

  // The graphic's own HTML, whatever the package called the folder.
  const htmlPath = Object.keys(zip.files).find((n) => n.endsWith('.html') && !n.includes('controlpanel'))!;
  expect(htmlPath).toBeTruthy();
  const html = await zip.file(htmlPath)!.async('string');

  // THE DRAWN LOOKS TRAVELLED: the designer's layers, our role stamps, the rules that hide
  // them, the table that says when each shows and the runtime that reads it — all inside the
  // one file (docs/SVG_BEHAVIOUR_PLAN.md §5).
  for (const token of ['answer.selected/A', 'answer.selected/B', 'answer.selected/C', 'answer.selected/D', 'answer.correct/C', 'answer.wrong/A', 'locked']) {
    expect(html).toContain(`data-noacg-role="${token}"`);
  }
  expect(html).toContain('.imported-design-look');
  expect(html).toContain('var NOACG_BEHAVIOUR = ');
  expect(html).toContain('function noacgRepaint(');
  // THE MACHINE TRAVELLED: it lives in the template's own data block, so the arcs and their
  // operator events are in the file rather than in a registry the playout machine cannot ask.
  expect(html).toContain('"machine"');
  for (const event of ['select', 'lock', 'judge']) expect(html).toContain(`"event": "${event}"`);

  // Unpack the whole package and run the graphic the way CasparCG does: as a local file.
  const dir = testInfo.outputPath('caspar');
  for (const [name, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    const target = nodePath.join(dir, name);
    mkdirSync(nodePath.dirname(target), { recursive: true });
    writeFileSync(target, await entry.async('nodebuffer'));
  }
  // Listening BEFORE the navigation, or the check could never fire — which is the shape of a
  // guard that passes for the wrong reason.
  const missing: string[] = [];
  // Off the app first: a font it is still loading is cut off by the navigation, and is not the package's.
  await page.goto('about:blank');
  page.on('requestfailed', (r) => missing.push(r.url()));
  await page.goto(pathToFileURL(nodePath.join(dir, htmlPath)).href);

  const lit = () => page.locator('.imported-design-look.imported-design-on');
  await page.evaluate(() => {
    const w = window as unknown as { play?: () => void; update?: (d: string) => void };
    w.play?.();
    w.update?.(JSON.stringify({ f5: 'C', f6: 'B' }));
  });
  // Nothing is lit until a state says so — the entrance is not a verdict.
  await expect(lit()).toHaveCount(0);

  const fire = (event: string) =>
    page.evaluate((e) => {
      (window as unknown as { noacgDispatch?: (n: string) => void }).noacgDispatch?.(e);
    }, event);

  await fire('select');
  await expect(page.locator('[data-noacg-role~="answer.selected/B"]')).toHaveClass(/imported-design-on/);
  await fire('lock');
  await expect(page.locator('[data-noacg-role~="locked"]')).toHaveClass(/imported-design-on/);
  await fire('judge');
  await expect(page.locator('[data-noacg-role~="answer.correct/C"]')).toHaveClass(/imported-design-on/);
  await expect(page.locator('[data-noacg-role~="answer.wrong/A"]')).toHaveClass(/imported-design-on/);
  await shot(page, '7-quiz-exported-standalone');

  // Nothing reached for the network or for a file the package does not carry.
  expect(missing).toEqual([]);
});

test('imported board: copy the design cannot hold is WARNED about on the cue editor, never clipped', async ({ page }) => {
  // THE SECOND HALF OF THE OWNER'S FIT RULING (2026-08-23, docs/SVG_IMPORT_PLAN.md §3): a value
  // longer than the design was drawn for fills the panel, wraps into the room the artwork has
  // and shrinks to the readability floor - and past that it is WARNED ABOUT, never cut and never
  // allowed to reshape the artwork. The ladder shipped with only the first half built: the
  // runtime knew (noacgTextOverflow()) and no operator surface read it, so a too-long title
  // floored at 55% and ran off the board with nothing said before air.
  //
  // The warning is measured on the CUE EDITOR because that is where the value is typed. It comes
  // from the PREVIEW monitor's own report - the rendered graphic is the only thing that can
  // answer whether copy fits, which is why no source check stands in for this.
  await openImportDoor(page, QUIZ_SVG);
  await intoProduction(page, 'Overflow quiz', 'Warning Night');
  await settleDurableWrites(page);

  const question = page.getByTestId('cue-field-f0');
  const note = page.getByTestId('cue-overflow');

  // A question the board holds says nothing. The guard has to be verified quiet before it is
  // verified loud, or "it warns" would also be true of a surface that always warns.
  await question.fill('Which city hosted the first modern Olympics?');
  await expect(note).toHaveCount(0);
  await expect(page.getByTestId('cue-field-over-f0')).toHaveCount(0);

  // …and one no size can hold does. 400 characters is the value the ladder floors at 55% of the
  // drawn size (e2e/import-svg.spec.ts measures that end of it); here the claim is that the
  // operator is TOLD, in the box they are typing into and once at the top of the editor.
  await question.fill('A'.repeat(400));
  await expect(note).toContainText('too long for the design');
  await expect(note).toContainText('Question');
  await expect(page.getByTestId('cue-field-over-f0')).toBeVisible();
  await shot(page, '8-overflow-warned');

  // The copy is whole in the graphic - warned about, not trimmed to make the warning go away.
  const air = page.frameLocator('[data-testid="production-preview"] iframe[title="Cue preview"]');
  await expect(air.locator('#f0')).toHaveText('A'.repeat(400));

  // Shortening it clears the warning, so it tracks the value rather than latching on the cue.
  await question.fill('Which city?');
  await expect(note).toHaveCount(0);
  await expect(page.getByTestId('cue-field-over-f0')).toHaveCount(0);
});

test('imported board: the EXPORTED CONTROLLER carries the same warning, in the same words', async ({ page, context }) => {
  test.setTimeout(180_000);
  // PARITY IS THE POINT (docs/CONTROL_PANEL_PARITY.md §4): a warning only the in-app cockpit
  // shows is a warning a class operating from the exported package never sees, and the package
  // is the surface a show drops to when the network dies. This page ships without React, so its
  // copy of the sentence is BAKED from the same constants (controlModel.ts) rather than written
  // again - and only a driven controller can prove the baked half actually paints.
  //
  // It reads its own PREVIEW monitor: those frames are ordinary same-origin pages the controller
  // built, so the answer comes from the running graphic exactly as it does in the app.
  await openImportDoor(page, QUIZ_SVG);
  await intoProduction(page, 'Overflow quiz', 'Relay Night');
  await page.getByTestId('cue-field-f0').fill('A'.repeat(400));
  await expect(page.getByTestId('cue-overflow')).toContainText('too long for the design');
  // The typed value reaches the record after the draft's own delay (control/cueDraft.ts), which
  // the warning can beat: the export below reads the record, so wait for the value to be in it.
  await expect.poll(() => page.evaluate(async () => {
    const shows = await __noacgImport('/src/model/shows.ts');
    return shows.loadShows().find((s) => s.name === 'Relay Night')?.cues?.[0]?.values.f0?.length ?? 0;
  })).toBe(400);
  await settleDurableWrites(page);

  const b64 = await page.evaluate(async (production) => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const fresh = shows.loadShows().find((s) => s.name === production)!;
    const zip = await buildShowZipFor(fresh, 'html-overlay');
    return zip.generateAsync({ type: 'base64' });
  }, 'Relay Night');

  const zip = await JSZip.loadAsync(b64, { base64: true });
  const files = new Map<string, string>();
  for (const n of Object.keys(zip.files)) {
    // The package folder is named after the production, not a fixed slug. Text files only -
    // the relay helper serves strings, and a single-file overlay carries its assets inline.
    if (!zip.files[n].dir && /\.(html|json)$/.test(n)) {
      files.set(n.replace(/^[^/]+\//, ''), await zip.file(n)!.async('string'));
    }
  }
  const { serve } = relayServe(files);
  const origin = 'http://relay-overflow.local';

  const ctl = await context.newPage();
  await routeOrigin(ctl, origin, serve);
  await ctl.goto(`${origin}/controller.html`, { waitUntil: 'load' });

  // Nothing is on PREVIEW yet, so nothing is claimed. Quiet before loud, here too.
  await expect(ctl.locator('#ed-over')).toBeHidden();

  await ctl.locator('.cue').first().click();
  await ctl.locator('#v-preview').click();
  await expect(ctl.frameLocator('#stage-pvw iframe').locator('#f0')).toHaveText('A'.repeat(400), {
    timeout: 10_000,
  });

  // …and once the graphic is up with the copy it cannot hold, the operator is told - by the
  // summary and by the box, the same two places the app says it.
  await expect(ctl.locator('#ed-over')).toContainText('too long for the design', { timeout: 10_000 });
  await expect(ctl.locator('.field-over .over-mark')).toBeVisible();
  await shot(ctl, '9-overflow-warned-controller');
});

// ── The fallback surface: the CasparCG package's own standalone panel ──────────────────────
//
// THE DAY THE PLAYOUT MACHINE IS NOT THERE. A class that has exported its board for CasparCG has
// one folder and a browser, and `controlpanel.html` is the only operator surface left in it - no
// app, no rundown, no network. Both graphics the 2026-09-12 production runs are imported SVG
// boards, so this is where they land if the room's setup fails.
//
// It could not work at all until 2026-09-04: the CasparCG target wrote four files and none of
// them was a control panel, so the panel a student went looking for was not in the zip. Measured
// as "an imported design's panel does not pair", which it was not - the same target failed a
// catalog graphic identically, and the same imported board paired immediately out of the SPX
// package. The design and the target had moved together, so the difference could be attributed to
// either. Running both decisive designs against both targets separated them: the answer flipped on
// the TARGET every time and never on the design - both designs paired out of the SPX package, and
// neither could pair out of a CasparCG package, because that package contained no panel to open.
// Commit 3ed7793a carries the fix.
//
// Both boards are walked, because "it pairs" is not the claim - the claim is that every verb the
// student needs arrives at the graphic. A test that only proves pairing proves the class can see
// a panel, not that they can use it.

/** Export the open project as a CasparCG package and open the graphic and its bundled panel on
 *  one fake origin - the same recipe `e2e/control.spec.ts` uses for the SPX package, which is
 *  what makes the two comparable. */
async function casparPackageOnAir(
  page: Page,
  context: BrowserContext,
  origin: string,
): Promise<{ air: Page; panel: Page }> {
  await openExportWindow(page);
  await page.locator('.issue', { hasText: 'CasparCG export' }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Validate & download/ }).click(),
  ]);
  const zip = await JSZip.loadAsync(readFileSync(await download.path()));
  const files = new Map<string, string>();
  for (const n of Object.keys(zip.files)) {
    if (!zip.files[n].dir) files.set(n.replace(/^[^/]+\//, ''), await zip.file(n)!.async('string'));
  }
  const graphicFile = [...files.keys()].find((n) => n.endsWith('.html') && n !== 'controlpanel.html')!;
  const serve = (route: Route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\//, '') || graphicFile;
    const body = files.get(path);
    if (body == null) return route.fulfill({ status: 404, body: 'not in the package' });
    return route.fulfill({ status: 200, contentType: 'text/html', body });
  };

  const air = await context.newPage();
  await routeOrigin(air, origin, serve);
  await air.goto(`${origin}/${graphicFile}`, { waitUntil: 'load' });
  const panel = await context.newPage();
  await routeOrigin(panel, origin, serve);
  await panel.goto(`${origin}/controlpanel.html`, { waitUntil: 'load' });

  // PAIRED, and said so by the panel's own footer rather than by us. The two symptoms the
  // original repro recorded were the ABSENCE of these elements, so they are asserted by presence
  // and by content - `toBeHidden` would not do, because it also passes for an element that is
  // not in the document at all, which is exactly what a 404 body has.
  await expect(panel.locator('#status')).toContainText('connected', { timeout: 20_000 });
  await expect(panel.locator('.state-chip').first()).toBeVisible();
  // The "nothing is answering" banner exists on this page and is NOT showing. Read after the
  // panel's own 2500 ms grace period, or the check would pass simply by being early.
  await expect(panel.locator('#nolisten')).toHaveCount(1);
  await panel.waitForTimeout(3000);
  await expect(panel.locator('#nolisten')).not.toBeVisible();
  return { air, panel };
}

test('CasparCG package: the standalone panel drives the imported SCORE board, reset included', async ({ page, context }) => {
  test.setTimeout(180_000);
  await openImportDoor(page, SCORE_SVG);
  await finishIntoNewEditor(page);

  const { air, panel } = await casparPackageOnAir(page, context, 'http://caspar-score.local');
  const events = panel.locator('.events');
  const plusTeam1 = events.getByRole('button', { name: '⚡ +1' }).first();
  const minusTeam1 = events.getByRole('button', { name: '⚡ −1' }).first();
  // Team 1's figure on the panel and on the artwork - the same number in two places, which is
  // the whole point of the score behaviour owning no fields of its own.
  const boxTeam1 = panel.locator('.field[data-key="f2"] input.num-input');

  await panel.getByRole('button', { name: '▶ Play' }).click();

  // +1 twice, −1 once: the figure lands on the graphic AND in the operator's own box.
  await plusTeam1.click();
  await plusTeam1.click();
  await expect(air.locator('#f2')).toHaveText('2', { timeout: 10_000 });
  await expect(boxTeam1).toHaveValue('2');
  await minusTeam1.click();
  await expect(air.locator('#f2')).toHaveText('1', { timeout: 10_000 });

  // A second team, so New game has more than one figure to undo.
  await events.getByRole('button', { name: '⚡ +1' }).nth(1).click();
  await expect(air.locator('#f4')).toHaveText('1', { timeout: 10_000 });

  // NEW GAME - `MachineControl.set`, and the reason this walk exists at all. The standalone panel
  // ships without controlModel.ts and carries its own copy of the payload rule, so this is the
  // third and last surface where `set` had never been driven.
  await events.getByRole('button', { name: '⚡ New game' }).click();
  await expect(air.locator('#f2')).toHaveText('0', { timeout: 10_000 });
  await expect(air.locator('#f4')).toHaveText('0', { timeout: 10_000 });
  // The panel's own boxes moved with it. Without this half a later ✎ Update re-sends the finished
  // game and puts the old score straight back on air.
  await expect(boxTeam1).toHaveValue('0');
  await panel.getByRole('button', { name: '✎ Update' }).click();
  await expect(air.locator('#f2')).toHaveText('0', { timeout: 10_000 });

  await panel.close();
  await air.close();
});

test('CasparCG package: the standalone panel drives the imported QUIZ board through lock and reveal', async ({ page, context }) => {
  test.setTimeout(180_000);
  await openImportDoor(page, QUIZ_SVG);
  await finishIntoNewEditor(page);

  const { air, panel } = await casparPackageOnAir(page, context, 'http://caspar-quiz.local');
  const select = panel.getByRole('button', { name: '⚡ Select answer' });
  const lock = panel.getByRole('button', { name: '⚡ Lock it in' });

  // The structural guard travelled with the package: before Play nothing machine-side is legal.
  await expect(select).toBeDisabled();
  await expect(lock).toBeDisabled();

  // The answer the question is marked against, set before the round starts - a data write, which
  // never causes a transition and so can be made from anywhere.
  await panel.locator('.field', { hasText: 'Correct answer' })
    .getByRole('button', { name: 'C', exact: true }).click();

  await panel.getByRole('button', { name: '▶ Play' }).click();
  await expect(select).toBeEnabled();

  // The contestant's pick, chosen on the panel and read off the DRAWN layer in the graphic -
  // the designer's own marker, lit by the machine.
  await panel.locator('.field', { hasText: 'Selected answer' })
    .getByRole('button', { name: 'C', exact: true }).click();
  await select.click();
  await expect(air.locator('[data-noacg-role~="answer.selected/C"]')).toHaveClass(/imported-design-on/, { timeout: 10_000 });

  await lock.click();
  await expect(air.locator('[data-noacg-role~="locked"]')).toHaveClass(/imported-design-on/, { timeout: 10_000 });
  // …and the pick is structurally final. `select` has no arrow out of `locked`, and neither does
  // `revealChoice` - its only arrow leaves the hidden-pick `sealed` state, which this round never
  // entered. The guard is the graph, mirrored as greying, and it travelled in the package.
  await expect(select).toBeDisabled();
  await expect(panel.getByRole('button', { name: '⚡ Reveal choice' })).toBeDisabled();

  // The reveal, which is what a quiz is for: the designer's own correct-answer marker lights.
  await panel.getByRole('button', { name: '⚡ Reveal correct' }).click();
  await expect(air.locator('[data-noacg-role~="answer.correct/C"]')).toHaveClass(/imported-design-on/, { timeout: 10_000 });

  await panel.close();
  await air.close();
});

test('the mapping step explains itself: the name under an empty box, the count of what did not match, and one press that fills them with reasons', async ({ page }, testInfo) => {
  // THE OWNER'S ASK, 2026-09-05, straight after his sample board worked end to end
  // (https://github.com/NoaCG/NoaCG-Studio/issues/768): "it's such a hassle to
  // click through 16 boxes". A board whose answers are named but whose moment layers are called
  // "Layer 7" is the exact shape: the quiz is proposed, every drawn box stays empty, and nothing
  // used to say why. Now each empty box says the name that would have filled it - read off the
  // same word list the import matches, never a copy - the step counts what did not match, and
  // Fill them in guesses from where each hidden drawing sits and what colour it is, saying why
  // under every box it fills, with one Undo for the whole press.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080">
  <g id="Board"><rect x="0" y="600" width="1920" height="480" fill="#111"/></g>
  <text id="Question" data-name="Question" x="120" y="700" font-family="Arial" font-size="40" fill="#fff">Which river is the longest?</text>
  <text id="Answer_x20_A" data-name="Answer A" x="120" y="800" font-family="Arial" font-size="32" fill="#fff">Kemijoki</text>
  <text id="Answer_x20_B" data-name="Answer B" x="120" y="880" font-family="Arial" font-size="32" fill="#fff">Tornionjoki</text>
  <text id="Answer_x20_C" data-name="Answer C" x="120" y="960" font-family="Arial" font-size="32" fill="#fff">Oulujoki</text>
  <text id="Answer_x20_D" data-name="Answer D" x="120" y="1040" font-family="Arial" font-size="32" fill="#fff">Iijoki</text>
  <g id="Layer_x20_7" data-name="Layer 7" display="none"><rect x="100" y="770" width="600" height="44" fill="#f6a623"/></g>
  <g id="Layer_x20_8" data-name="Layer 8" display="none"><rect x="100" y="850" width="600" height="44" fill="#2f9e5b"/></g>
  <g id="Layer_x20_9" data-name="Layer 9" display="none"><rect x="100" y="770" width="600" height="44" fill="#a8323c"/></g>
  <g id="Layer_x20_10" data-name="Layer 10" display="none"><rect x="1500" y="640" width="260" height="52" fill="#f6a623"/></g>
  <g id="Layer_x20_11" data-name="Layer 11" display="none"><rect x="1500" y="850" width="120" height="44" fill="#2f9e5b"/></g>
</svg>`;
  const file = testInfo.outputPath('quiz-with-unnamed-moments.svg');
  writeFileSync(file, svg);
  await openImportDoor(page, file);

  // The quiz is proposed from its answers; the moments are not, and the boxes wear the role's
  // own word (the vocabulary ruling in docs/SVG_STATES_FROM_ARTWORK.md §7).
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('quiz');
  await expect(page.getByTestId('map-svg-quiz-row-0')).toContainText('Selected');
  await expect(page.getByTestId('map-svg-quiz-row-0')).toContainText('Correct');

  // 1. The name that would have filled each empty box, beside it.
  await expect(page.getByTestId('map-svg-quiz-selected-0-hint')).toHaveText('name it “Selected A”');
  await expect(page.getByTestId('map-svg-quiz-wrong-2-hint')).toHaveText('name it “Wrong C”');
  await expect(page.getByTestId('map-svg-quiz-locked-hint')).toHaveText('name it “Locked in”');
  // …and none under a box the names filled.
  await expect(page.getByTestId('map-svg-quiz-answer-0-hint')).toHaveCount(0);

  // 2. The count: four rows of three moments and a Row each (TL5: the answer's own drawing) plus
  //    the lock are seventeen empty boxes, and the file holds five hidden layers nothing is using.
  const notice = page.getByTestId('map-svg-unmatched');
  await expect(notice).toContainText('17 boxes');
  await expect(notice).toContainText('5 layers');

  // 3. One press. The two drawings across row A are told apart by colour - the red one is the
  //    wrong look, the amber one is what is left - row B's green one is its correct look, and the
  //    two plates off to the right fit no row, so the lock stays empty rather than guessed.
  await page.getByTestId('map-svg-fill-button').click();
  await expect(page.getByTestId('map-svg-fill-result')).toContainText('Filled 3 boxes');
  await expect(page.getByTestId('map-svg-quiz-wrong-0').locator('option:checked')).toHaveText('Layer 9 (hidden)');
  await expect(page.getByTestId('map-svg-quiz-wrong-0-why')).toContainText('the red drawing on row A');
  await expect(page.getByTestId('map-svg-quiz-selected-0').locator('option:checked')).toHaveText('Layer 7 (hidden)');
  await expect(page.getByTestId('map-svg-quiz-selected-0-why')).toContainText('the drawing left on row A');
  await expect(page.getByTestId('map-svg-quiz-correct-1').locator('option:checked')).toHaveText('Layer 8 (hidden)');
  await expect(page.getByTestId('map-svg-quiz-correct-1-why')).toContainText('the green drawing on row B');
  await expect(page.getByTestId('map-svg-quiz-locked').locator('option:checked')).toContainText('NoaCG');
  await expect(page.getByTestId('map-svg-quiz-locked-hint')).toHaveText('name it “Locked in”');
  await expect(notice).toHaveCount(0);

  // A box the reader changes drops its reason: the mark explains the fill's choice, not theirs.
  await page.getByTestId('map-svg-quiz-selected-0').selectOption({ label: 'Layer 10 (hidden)' });
  await expect(page.getByTestId('map-svg-quiz-selected-0-why')).toHaveCount(0);

  // Undo takes the PRESS back, not the minutes after it: the boxes the fill filled empty again,
  // with the names under them, the notice and the button; the box the reader set stays theirs.
  await page.getByTestId('map-svg-fill-undo').click();
  await expect(page.getByTestId('map-svg-quiz-wrong-0').locator('option:checked')).toContainText('NoaCG');
  await expect(page.getByTestId('map-svg-quiz-wrong-0-hint')).toHaveText('name it “Wrong A”');
  await expect(page.getByTestId('map-svg-quiz-correct-1').locator('option:checked')).toContainText('NoaCG');
  await expect(page.getByTestId('map-svg-quiz-selected-0').locator('option:checked')).toHaveText('Layer 10 (hidden)');
  await expect(notice).toContainText('16 boxes');
  await expect(page.getByTestId('map-svg-fill-button')).toBeVisible();
});

test('Fill them in measures the board in the bundled face its text names', async ({ page }) => {
  // The other half of the bridge parity case (e2e/bridge.spec.ts, #3023): the same file, set in
  // Oswald, through the studio's own press. Layer 7 sits just right of row A's words as Oswald
  // draws them, so it is no row's look and, the one drawing left, fills the lock.
  await openImportDoor(page, fileURLToPath(new URL('./fixtures/oswald-quiz-board.svg', import.meta.url)));
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('quiz');
  const notice = page.getByTestId('map-svg-unmatched');
  await expect(notice).toContainText('17 boxes');
  await expect(notice).toContainText('2 layers');
  await page.getByTestId('map-svg-fill-button').click();
  await expect(page.getByTestId('map-svg-fill-result')).toContainText('Filled 2 boxes');
  await expect(page.getByTestId('map-svg-quiz-correct-1').locator('option:checked')).toHaveText('Layer 8 (hidden)');
  await expect(page.getByTestId('map-svg-quiz-locked').locator('option:checked')).toHaveText('Layer 7 (hidden)');
  await expect(page.getByTestId('map-svg-quiz-selected-0').locator('option:checked')).toContainText('NoaCG');
});

test('the unmatched count leaves out the plate the board is drawn on', async ({ page }, testInfo) => {
  // A VOTE BOARD IS WHERE THE COUNT WENT WRONG
  // (https://github.com/NoaCG/NoaCG-Studio/blob/1a017c93652405537d8d2d327c6d6ccaed4fe935/docs/acceptance/owner-queue/2026-09-09-c-the-unmatched-count-stops-naming-plates.md).
  // The vote's `bar` role is a
  // GAUGE, and a gauge is filled from any drawing at all, so while its boxes are empty every
  // rectangle in the file is pooled - the full-bleed plate the board is drawn on included. The
  // notice then told the author their file has a layer nothing is using and sent them off to
  // rename the backdrop, at exactly the moment it is gated to fire.
  //
  // The board below is the shape the backlog describes: a student drew a plate, a rule under the
  // title, a track per row and a bar over each track, and named none of them for a vote role - so
  // they pick the behaviour by hand. The drawing itself says the question, the options and their
  // figures (typeReading.ts), so what is left is drawn: seven of the eight unclaimed layers are
  // things they could name; the eighth is the board itself.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080">
  <rect id="Backplate" data-name="Backplate" x="0" y="0" width="1920" height="1080" fill="#0b0f14"/>
  <rect id="Header_x20_rule" data-name="Header rule" x="160" y="250" width="1600" height="8" fill="#f6a623"/>
  <text id="Prompt" data-name="Prompt" x="160" y="200" font-family="Arial" font-size="56" fill="#fff">Which river is the longest?</text>
  <rect id="Track_x20_1" data-name="Track 1" x="160" y="360" width="1600" height="60" fill="#1c2530"/>
  <rect id="Track_x20_2" data-name="Track 2" x="160" y="500" width="1600" height="60" fill="#1c2530"/>
  <rect id="Track_x20_3" data-name="Track 3" x="160" y="640" width="1600" height="60" fill="#1c2530"/>
  <rect id="Meter_x20_1" data-name="Meter 1" x="160" y="360" width="900" height="60" fill="#f6a623"/>
  <rect id="Meter_x20_2" data-name="Meter 2" x="160" y="500" width="700" height="60" fill="#f6a623"/>
  <rect id="Meter_x20_3" data-name="Meter 3" x="160" y="640" width="500" height="60" fill="#f6a623"/>
  <text id="Nimi_x20_1" data-name="Nimi 1" x="200" y="400" font-family="Arial" font-size="34" fill="#fff">Kemijoki</text>
  <text id="Nimi_x20_2" data-name="Nimi 2" x="200" y="540" font-family="Arial" font-size="34" fill="#fff">Tornionjoki</text>
  <text id="Nimi_x20_3" data-name="Nimi 3" x="200" y="680" font-family="Arial" font-size="34" fill="#fff">Oulujoki</text>
  <text id="Luku_x20_1" data-name="Luku 1" x="1620" y="400" font-family="Arial" font-size="34" fill="#fff">41</text>
  <text id="Luku_x20_2" data-name="Luku 2" x="1620" y="540" font-family="Arial" font-size="34" fill="#fff">33</text>
  <text id="Luku_x20_3" data-name="Luku 3" x="1620" y="680" font-family="Arial" font-size="34" fill="#fff">26</text>
</svg>`;
  const file = testInfo.outputPath('vote-board-with-a-plate.svg');
  writeFileSync(file, svg);
  await openImportDoor(page, file);

  // No name here says a behaviour, so the reader picks one - the case the notice was written for.
  await page.getByTestId('map-svg-behaviour-kind').selectOption('poll');

  // Eleven empty boxes (a bar, a count and a winner for each of the three options, the total and
  // the badge) and SEVEN layers - the plate is not one of them, because "name it as
  // the line under each box says" is not something anybody can do to the board's own backdrop.
  // The header rule and the three tracks stay counted: a track behind a bar really could be the
  // bar, and over the repo's artwork corpus nothing separates the two by size.
  const notice = page.getByTestId('map-svg-unmatched');
  await expect(notice).toContainText('11 boxes');
  await expect(notice).toContainText('7 layers');
});

// ── THE SHOW CORPUS (docs/SVG_BEHAVIOUR_SHOWS.md) ────────────────────────────────────────────
//
// Six graphics American game shows and late-night talk shows put on air with operator commands
// during the show, drawn the way a student draws them (e2e/fixtures/svg-shows/README.md) and
// walked the way a person walks them: drop, check what the names proposed, into a production,
// Take, press the buttons, read which of the designer's layers is lit inside the program frame.
// They are the reuse test of the behaviour system run for real: five needed a recipe of the
// shipped shape and three field kinds, one binds with a switch and a choice alone.

const SHOW = (name: string) => fileURLToPath(new URL(`./fixtures/svg-shows/${name}.svg`, import.meta.url));

/** The program frame's lit / dark readers for one page, shared by the six walks below. */
function onAir(page: Page) {
  const air = page.frameLocator('[data-testid="program-stage"] iframe');
  const layer = (token: string) => air.locator(`[data-noacg-role~="${token}"]`);
  return {
    air,
    layer,
    lit: (token: string) => expect(layer(token)).toHaveClass(/imported-design-on/),
    dark: (token: string) => expect(layer(token)).not.toHaveClass(/imported-design-on/),
  };
}

/** A picker on the mapping step has something in it - the names filled it. */
async function filled(page: Page, testid: string) {
  expect(await page.getByTestId(testid).inputValue(), `${testid} should be filled from the layer names`).not.toBe('');
}

test('survey board: reveal in any order lights the row and adds its points to the total, and the fourth strike is greyed', async ({ page }) => {
  // The Family Feud board (brief C5 with a strike count). The reveals are self-transitions whose
  // press SETS that row's own field, the strikes are a counter whose ceiling is the machine's,
  // and the total is the runtime's sum over what is revealed.
  test.slow();
  await openImportDoor(page, SHOW('survey-board'));
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('survey');
  await expect(page.getByTestId('map-svg-recipe-count')).toHaveValue('8');
  await filled(page, 'map-svg-recipe-strike.3');
  await filled(page, 'map-svg-recipe-total');
  await filled(page, 'map-svg-recipe-answer.revealed-7');
  // The eight answers, their eight figures and the total are written by the board, so none of
  // them is a field the operator types - the step marks every one.
  await expect(page.locator('[data-testid^="map-svg-driven-"]')).toHaveCount(17);
  await shot(page, '30-survey-mapping');

  await intoProduction(page, 'Survey board', 'Feud night');
  await settleDurableWrites(page);
  const actions = page.getByTestId('cue-actions');
  await expect(actions).toContainText('Reveal 3');
  await expect(actions).toContainText('Strike');
  await expect(actions).toContainText('Reset board');

  // The answers are one box, a line per slot; the question is the artwork's own field.
  await page.getByTestId('cue-field-f1').fill('Toaster | 32\nFridge | 24\nKettle | 15');
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('action-log')).toContainText('Took');
  const { layer, lit, dark } = onAir(page);
  await dark('answer/3');
  await expect(layer('total')).toHaveText('0');

  await actions.getByRole('button', { name: /Reveal 3$/ }).click();
  await lit('answer/3');
  await lit('points/3');
  await lit('answer.revealed/3');
  await expect(layer('answer/3')).toHaveText('Kettle');
  await expect(layer('total')).toHaveText('15');
  await dark('answer/1');
  await actions.getByRole('button', { name: /Reveal 1$/ }).click();
  await lit('answer/1');
  await expect(layer('total')).toHaveText('47');
  await shot(page, '31-survey-two-revealed');

  // Three strikes and the button greys itself: the fourth press is refused by the machine, so
  // the operator's box can never run past the X's the artwork has.
  const strike = actions.getByRole('button', { name: /Strike$/ });
  await strike.click();
  await lit('strike.1');
  await dark('strike.2');
  await strike.click();
  await strike.click();
  await lit('strike.3');
  await expect(strike).toBeDisabled();
  await expect(page.getByTestId('cue-field-f10')).toHaveValue('3');
  await actions.getByRole('button', { name: /Undo strike/ }).click();
  await dark('strike.3');
  await lit('strike.2');
  await shot(page, '32-survey-strikes');

  // Reset puts every row's own field and the count back, through `set`, so the boxes move too.
  await actions.getByRole('button', { name: /Reset board/ }).click();
  await dark('answer/3');
  await dark('strike.1');
  await expect(layer('total')).toHaveText('0');
  await expect(page.getByTestId('cue-field-f4')).toHaveValue('off');
});

test('stepped list: Next reveals the entries from ten down to one, each staying up, the mark on the newest', async ({ page }) => {
  // The late-night top ten. The whole behaviour is the default path - one step per entry - so
  // the operator's Next (and SPX's Continue) drives it with no event of the recipe's own; each
  // row's look is a rule for that row naming every step from its own onward.
  test.slow();
  await openImportDoor(page, SHOW('top-ten-list'));
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('list');
  await expect(page.getByTestId('map-svg-recipe-count')).toHaveValue('10');
  await filled(page, 'map-svg-recipe-item.mark-9');
  await expect(page.getByTestId('map-svg-options')).toContainText(/last number down/i);
  await intoProduction(page, 'Top ten', 'Late night');
  await settleDurableWrites(page);

  // The entries are one box, line 1 being number 1. The ten rank numerals are drawn
  // `static:Rank 10`, so they stay drawing rather than arriving as ten boxes to untick, and the
  // title is the artwork's only field - the box is the one after it.
  await page.getByTestId('cue-field-f1').fill('One\nTwo\nThree\nFour\nFive\nSix\nSeven\nEight\nNine\nTen');
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('action-log')).toContainText('Took');
  const { layer, lit, dark } = onAir(page);
  await dark('item/10');
  await dark('item/1');

  await page.getByTestId('verb-next').click();
  await lit('item/10');
  await lit('item.mark/10');
  await expect(layer('item/10')).toHaveText('Ten');
  await dark('item/9');
  await page.getByTestId('verb-next').click();
  await lit('item/9');
  await lit('item/10');
  await lit('item.mark/9');
  await dark('item.mark/10');
  await expect(layer('item/9')).toHaveText('Nine');
  await shot(page, '33-top-ten-two-in');
});

test('lineup with a segment bug and a coming-up strip: Next guest walks the list, past guests dim, and the extras compose beside it', async ({ page }) => {
  // Plan §9f, the nearly machineless graphic, with the verb it lacked. Who is on is a number
  // field the row-pick kind reads; the group of states exists only to grey Next on the last guest.
  test.slow();
  await openImportDoor(page, SHOW('guest-lineup'));
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('lineup');
  await expect(page.getByTestId('map-svg-recipe-count')).toHaveValue('4');
  await filled(page, 'map-svg-recipe-guest.done-3');
  await expect(page.getByTestId('map-svg-extras')).toContainText('1 switch · 1 choice');
  await intoProduction(page, 'Tonight', 'Late night');
  await settleDurableWrites(page);

  const actions = page.getByTestId('cue-actions');
  await expect(actions).toContainText('Next guest');
  await expect(actions).toContainText('Show Coming up next');
  await expect(actions).toContainText('Monologue');
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('action-log')).toContainText('Took');
  const { lit, dark } = onAir(page);
  await dark('guest.now/1');

  const next = actions.getByRole('button', { name: /Next guest/ });
  await next.click();
  await lit('guest.now/1');
  await expect(page.getByTestId('cue-field-f5')).toHaveValue('1');
  await next.click();
  await lit('guest.now/2');
  await dark('guest.now/1');
  await lit('guest.done/1');
  await dark('guest.done/2');
  // Straight to the last guest: everyone before is done, and Next has nowhere to go.
  await actions.getByRole('button', { name: /Guest 4$/ }).click();
  await lit('guest.now/4');
  await lit('guest.done/3');
  await expect(next).toBeDisabled();
  await actions.getByRole('button', { name: /Previous guest/ }).click();
  await lit('guest.now/3');
  await dark('guest.done/3');
  await shot(page, '34-lineup-third-guest');

  // The switch and the choice beside it: three parallel groups on one card.
  await actions.getByRole('button', { name: /Show Coming up next/ }).click();
  await lit('switch.coming-up-next.on');
  await actions.getByRole('button', { name: /Desk$/ }).click();
  await lit('choice.segment.option/DESK');
  await lit('guest.now/3');
  await shot(page, '35-lineup-with-extras');
});

test('route restyled in Illustrator: Stop ids keep their names, Next stop draws the track in and fills the stop, Previous stop takes it back', async ({ page }) => {
  // The owner's case (docs/work-specs/route-behaviour): a Milestone track restyled into a station
  // map imported as the goal meter. Named the route's way and exported from Illustrator, whose
  // ids (`Stop_1`) are the only names the file has, it is a route with a box per stop, Next stop
  // and Previous stop.
  test.setTimeout(120_000);
  await openImportDoor(page, SHOW('station-route'));
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('route');
  await expect(page.getByTestId('map-svg-recipe-count')).toHaveValue('5');
  await filled(page, 'map-svg-recipe-stop.track-4');
  await filled(page, 'map-svg-recipe-stop.reached-4');
  await intoProduction(page, 'Stations', 'Touring show');
  await settleDurableWrites(page);

  const actions = page.getByTestId('cue-actions');
  const next = actions.getByRole('button', { name: /Next stop/ });
  const back = actions.getByRole('button', { name: /Previous stop/ });
  await expect(next).toBeVisible();
  await expect(back).toBeVisible();
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('action-log')).toContainText('Took');
  const { air, layer, lit, dark } = onAir(page);
  await dark('stop.track/1');
  await dark('stop.reached/1');
  await expect(back).toBeDisabled();

  await next.click();
  await lit('stop.track/1');
  await lit('stop.reached/1');
  await dark('stop.track/2');
  // The track was DRAWN in, and it rests as drawn: no dash is left on its stroke.
  await expect.poll(() => layer('stop.track/1').evaluate((el) => (el as unknown as { noacgDraw?: { share: number } }).noacgDraw?.share)).toBe(1);
  await expect(layer('stop.track/1').locator('path')).toHaveCSS('stroke-dasharray', 'none');
  await expect(page.getByTestId('cue-field-f5')).toHaveValue('1');
  await next.click();
  await lit('stop.reached/2');
  await lit('stop.reached/1');
  await back.click();
  await dark('stop.reached/2');
  await dark('stop.track/2');
  await lit('stop.track/1');
  for (let k = 2; k <= 5; k++) await next.click();
  await lit('stop.track/5');
  await expect(next).toBeDisabled();

  // A stop renamed in its box is renamed on air.
  await page.getByTestId('cue-field-f2').fill('Harbour Steps');
  await page.getByTestId('verb-update').click();
  await expect(air.locator('#f2')).toHaveText('Harbour Steps');
  await shot(page, '36-route-last-stop');

  // Taken again mid-show, the cue keeps its place while the buttons start over: a Next past the
  // end still shows the last stop rather than none.
  await page.getByTestId('verb-out').click();
  await page.getByTestId('verb-take').click();
  await lit('stop.track/5');
  await next.click();
  await expect(page.getByTestId('cue-field-f5')).toHaveValue('6');
  await lit('stop.track/5');
  await lit('stop.reached/5');
  await lit('stop.reached/1');
});

test('puzzle board: one press reveals the guessed letter, one takes it back, and Solve shows the rest', async ({ page }) => {
  // The Wheel of Fortune board: every tile's truth is derived from one typed phrase, character
  // by character, by the runtime's puzzle kind - a data write, never a state per letter. The
  // press that reveals a letter is `add`, the list twin of `adjust`: the surface appends the
  // Guess box to the revealed list and the whole list rides the event, so the operator's own box
  // moves with the board and the data road (type the letters, Update) still works beside it.
  test.slow();
  await openImportDoor(page, SHOW('puzzle-board'));
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('puzzle');
  await expect(page.getByTestId('map-svg-recipe-count')).toHaveValue('14');
  await filled(page, 'map-svg-recipe-tile.used-13');
  await filled(page, 'map-svg-recipe-solved');
  await intoProduction(page, 'Puzzle', 'Game night');
  await settleDurableWrites(page);

  // The category is the artwork's field; the phrase, the revealed letters and the guess are
  // the recipe's, in that order.
  await page.getByTestId('cue-field-f1').fill('SURVEY SAYS');
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('action-log')).toContainText('Took');
  const { layer, lit, dark } = onAir(page);
  await lit('tile.used/1');
  await lit('tile.used/6');
  await dark('tile.used/7'); // the space
  await lit('tile.used/11');
  await dark('tile.used/12'); // past the phrase
  await dark('tile/1');
  await expect(layer('tile/1')).toHaveText('S');
  await shot(page, '36-puzzle-blank');

  // ONE PRESS PER LETTER. The guess rides the event appended to the revealed list, and the list
  // box on this page reads what air reads; a second press with the same letter adds nothing.
  const actions = page.getByTestId('cue-actions');
  const reveal = actions.getByRole('button', { name: /Reveal letter$/ });
  const revealed = page.getByTestId('cue-field-f2');
  await page.getByTestId('cue-field-f3').fill('R');
  await reveal.click();
  await lit('tile/3'); // R
  await dark('tile/1'); // S, not yet
  await expect(revealed).toHaveValue('R');
  await page.getByTestId('cue-field-f3').fill('S');
  await reveal.click();
  await lit('tile/1'); // S
  await lit('tile/8'); // the second S
  await expect(revealed).toHaveValue('R\nS');
  await reveal.click();
  await expect(revealed).toHaveValue('R\nS');
  await shot(page, '37-puzzle-two-pressed');

  // The honest inverse: the last line equal to the guess comes out, and the tiles go dark.
  await actions.getByRole('button', { name: /Undo letter$/ }).click();
  await dark('tile/1');
  await lit('tile/3');
  await expect(revealed).toHaveValue('R');

  // The data road still works beside the press: typed on one line, the letters still read.
  await revealed.fill('RSTLNE');
  await page.getByTestId('verb-update').click();
  await lit('tile/1'); // S
  await lit('tile/3'); // R
  await lit('tile/5'); // E
  await dark('tile/2'); // U
  await dark('tile/6'); // Y
  await shot(page, '37-puzzle-rstlne');

  await page.getByTestId('cue-actions').getByRole('button', { name: /Solve$/ }).click();
  await lit('tile/2');
  await lit('tile/6');
  await lit('solved');
  await dark('tile/7');
  await shot(page, '38-puzzle-solved');
});

test('bid and price reveal: the typed price stays behind the cover until one press, and the winner is a choice', async ({ page }) => {
  // The Price Is Right. A switch cannot do this - hidden text is never a field - so the price is
  // a written layer the recipe's own field fills, shown from the Revealed step on, with the
  // drawn cover up until then. The four bids are plain number fields; the winner is a choice.
  test.slow();
  await openImportDoor(page, SHOW('price-reveal'));
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('reveal');
  await filled(page, 'map-svg-recipe-secret');
  await filled(page, 'map-svg-recipe-cover');
  await expect(page.getByTestId('map-svg-extras')).toContainText('1 choice');
  await intoProduction(page, 'Actual retail price', 'Game night');
  await settleDurableWrites(page);

  // Item, then four names and four bids, are the artwork's fields; the reveal box follows.
  await page.getByTestId('cue-field-f9').fill('1399');
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('action-log')).toContainText('Took');
  const { layer, lit, dark } = onAir(page);
  await lit('cover');
  await dark('secret');
  await shot(page, '39-price-sealed');

  const actions = page.getByTestId('cue-actions');
  await actions.getByRole('button', { name: /Reveal$/ }).click();
  await lit('secret');
  await dark('cover');
  await expect(layer('secret')).toHaveText('1399');
  await actions.getByRole('button', { name: /\b2$/ }).click();
  await lit('choice.winner.option/2');
  await dark('choice.winner.option/1');
  await shot(page, '40-price-revealed');
});

test('bracket: no recipe at all - the slots are typed, the match highlight is a choice and the crown a switch', async ({ page }) => {
  // Brief C6 in its own words: the bracket is data. What the file cannot say (the winner of match
  // 1 moving up by itself) is recorded in docs/SVG_BEHAVIOUR_PLAN.md §13, not worked around here.
  test.slow();
  await openImportDoor(page, SHOW('bracket'));
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('none');
  await expect(page.getByTestId('map-svg-extras')).toContainText('1 switch · 1 choice');
  await expect(page.getByTestId('map-svg-extras').locator('[data-testid^="map-svg-extra-use-"]')).toHaveCount(8);
  await intoProduction(page, 'Bracket', 'Finals');
  await settleDurableWrites(page);

  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('action-log')).toContainText('Took');
  const { lit, dark } = onAir(page);
  const actions = page.getByTestId('cue-actions');
  await actions.getByRole('button', { name: /\b3$/ }).click();
  await lit('choice.match.option/3');
  await dark('choice.match.option/1');
  await actions.getByRole('button', { name: /Show Crown/ }).click();
  await lit('switch.crown.on');
  await shot(page, '41-bracket');
});

test('bingo caller: one press lights the number and rings it, the readouts follow, and Take back and New game undo it', async ({ page }) => {
  // The seventh show graphic (docs/SVG_BEHAVIOUR_SHOWS.md §4g): the `row-set` kind proven on
  // artwork. What has been called is ONE line list; a tile lights while its key is listed, the
  // newest wears the ring, and the readouts derive from the same field. Calling is `add`, the
  // list twin of `adjust` - the same press the puzzle's Reveal letter rides.
  test.slow();
  await openImportDoor(page, SHOW('bingo-board'));
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('bingo');
  await expect(page.getByTestId('map-svg-recipe-count')).toHaveValue('25');
  await filled(page, 'map-svg-recipe-called.last-6');
  await filled(page, 'map-svg-recipe-number-24');
  await filled(page, 'map-svg-recipe-latest');
  await filled(page, 'map-svg-recipe-tally');
  // The twenty-five numerals, the big number and the count are written by the board, so none of
  // them is a field the operator types - a numeral NAMED for its tile stays the student's drawing
  // (the unnamed kind arrives as a field to untick: https://github.com/NoaCG/NoaCG-Studio/blob/745c6f2dcd9ce5e82cc6655c652e08f0568800fd/docs/backlog/decorative-numerals-arrive-as-fields.md).
  await expect(page.locator('[data-testid^="map-svg-driven-"]')).toHaveCount(27);
  await shot(page, '42-bingo-mapping');

  await intoProduction(page, 'Bingo caller', 'Bingo night');
  await settleDurableWrites(page);
  const actions = page.getByTestId('cue-actions');
  await expect(actions).toContainText('Call it');
  await expect(actions).toContainText('Take back');
  await expect(actions).toContainText('New game');

  // The title and the two captions are the artwork's fields; the list and the number to call are
  // the recipe's, after them.
  const called = page.getByTestId('cue-field-f3');
  const toCall = page.getByTestId('cue-field-f4');
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('action-log')).toContainText('Took');
  const { layer, lit, dark } = onAir(page);
  await dark('called/7');
  await dark('latest');
  await expect(layer('tally')).toHaveText('0');
  await expect(layer('number/7')).toHaveText('7');

  const callIt = actions.getByRole('button', { name: /Call it$/ });
  await toCall.fill('7');
  await callIt.click();
  await lit('called/7');
  await lit('called.last/7');
  await lit('latest');
  await expect(layer('latest')).toHaveText('7');
  await expect(layer('tally')).toHaveText('1');
  await expect(called).toHaveValue('7');
  await shot(page, '43-bingo-first-call');

  await toCall.fill('12');
  await callIt.click();
  await lit('called/12');
  await lit('called.last/12');
  await dark('called.last/7');
  await lit('called/7');
  await expect(layer('latest')).toHaveText('12');
  await expect(layer('tally')).toHaveText('2');
  await expect(called).toHaveValue('7\n12');
  await shot(page, '44-bingo-two-called');

  // Take back removes the number in the box - the honest inverse - and the ring goes back to 7.
  await actions.getByRole('button', { name: /Take back$/ }).click();
  await dark('called/12');
  await lit('called.last/7');
  await expect(layer('latest')).toHaveText('7');
  await expect(layer('tally')).toHaveText('1');
  await expect(called).toHaveValue('7');

  // New game clears both boxes through `set`, and the big number hides again.
  await actions.getByRole('button', { name: /New game$/ }).click();
  await dark('called/7');
  await dark('latest');
  await expect(layer('tally')).toHaveText('0');
  await expect(called).toHaveValue('');
  await expect(toCall).toHaveValue('');
});

test('standings: points move a row into its new place, the position numbers stay with their slots, and a tie shares a place', async ({ page }) => {
  // The owner's own practice file (docs/svg-samples/results-board.svg), the one he walked when he
  // asked for "a ranking that would also reorder the names and the position number just by adding
  // or subtracting points" (https://github.com/NoaCG/NoaCG-Studio/issues/787). The `rank` kind orders
  // the rows and a PLACE rule moves each row's name and points into the slot the order gives it;
  // the position numbers are the SLOTS' and are rewritten rather than moved.
  test.slow();
  await openImportDoor(page, fileURLToPath(new URL('../docs/svg-samples/results-board.svg', import.meta.url)));
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('ranking');
  await expect(page.getByTestId('map-svg-recipe-count')).toHaveValue('6');
  await filled(page, 'map-svg-recipe-competitor-5');
  await filled(page, 'map-svg-recipe-points-5');
  await filled(page, 'map-svg-recipe-position-5');
  await expect(page.getByTestId('map-svg-option-lowestFirst')).toBeVisible();
  // The six position numbers are written by the board, so none of them is a field to type.
  await expect(page.locator('[data-testid^="map-svg-driven-"]')).toHaveCount(6);
  await shot(page, '45-standings-mapping');

  await intoProduction(page, 'Standings', 'League night');
  await settleDurableWrites(page);
  const actions = page.getByTestId('cue-actions');
  await expect(actions).toContainText('Row 3 name');
  await expect(actions).toContainText('Reset points');

  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('action-log')).toContainText('Took');
  const { air, layer } = onAir(page);

  // Where each drawn row stands before anything moves, read off the names on air. Eli North is
  // second on 88, Noel Kivi third on 81.
  const idOf = async (name: string) => (await air.locator('text', { hasText: name }).first().getAttribute('id'))!;
  const eli = await idOf('Eli North');
  const noel = await idOf('Noel Kivi');
  const noelPoints = await idOf('81');
  const top = async (id: string) => (await air.locator(`#${id}`).boundingBox())!.y;
  const slot2 = await top(eli);
  const slot3 = await top(noel);
  expect(slot3).toBeGreaterThan(slot2);
  const at = (id: string, y: number) => expect.poll(() => top(id)).toBeCloseTo(y, 0);
  const positions = async () => Promise.all([1, 2, 3, 4, 5, 6].map((n) => layer(`position/${n}`).textContent()));
  expect(await positions()).toEqual(['1', '2', '3', '4', '5', '6']);

  // A TYPED figure is a data write: Noel draws level with Eli. A tie keeps the drawn order, so
  // nobody moves - but the third slot now reads 2, because two rows share second place.
  const noelBox = page.getByTestId(`cue-field-${noelPoints}`);
  await noelBox.fill('88');
  await page.getByTestId('verb-update').click();
  await expect(air.locator(`#${noelPoints}`)).toHaveText('88');
  await expect.poll(positions).toEqual(['1', '2', '2', '4', '5', '6']);
  await at(noel, slot3);

  // ONE PRESS MORE and Noel overtakes: his name and his points glide into the second slot, Eli
  // drops into the third, and the numbers in the slots are 1, 2, 3 again.
  await page.getByTestId('cue-action-up3').click();
  await expect(noelBox).toHaveValue('89');
  await at(noel, slot2);
  await at(noelPoints, slot2);
  await at(eli, slot3);
  await expect.poll(positions).toEqual(['1', '2', '3', '4', '5', '6']);
  await shot(page, '46-standings-overtaken');

  // The correction puts him back where he was drawn.
  await page.getByTestId('cue-action-down3').click();
  await page.getByTestId('cue-action-down3').click();
  await expect(noelBox).toHaveValue('87');
  await at(noel, slot3);
  await at(eli, slot2);

  // Reset points: every figure is 0, so every row ties and stands in the order it was drawn.
  await actions.getByRole('button', { name: /Reset points$/ }).click();
  await expect(noelBox).toHaveValue('0');
  await expect.poll(positions).toEqual(['1', '1', '1', '1', '1', '1']);
  await at(noel, slot3);
  await at(eli, slot2);
});

test('standings, lowest first: the smallest figure takes the top slot the moment the table arrives', async ({ page }) => {
  // Times and golf scores rank the other way. The same drawn table with the option ticked sorts
  // on arrival: a state entry puts every row in its place at once rather than gliding there.
  test.slow();
  await openImportDoor(page, fileURLToPath(new URL('../docs/svg-samples/results-board.svg', import.meta.url)));
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('ranking');
  await page.getByTestId('map-svg-option-lowestFirst').check();
  await intoProduction(page, 'Race times', 'Sprint night');
  await settleDurableWrites(page);
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('action-log')).toContainText('Took');
  const { air, layer } = onAir(page);
  const top = async (name: string) => (await air.locator('text', { hasText: name }).first().boundingBox())!.y;
  // Jonas Vale was drawn last on 61 and Mara Voss first on 96: they trade the two end slots.
  const first = await layer('position/1').boundingBox();
  const last = await layer('position/6').boundingBox();
  await expect.poll(() => top('Jonas Vale')).toBeCloseTo(first!.y, -1);
  await expect.poll(() => top('Mara Voss')).toBeCloseTo(last!.y, -1);
  expect(await top('Otto Lehto')).toBeLessThan(await top('Ina Berg'));
});

test('CasparCG package: the standalone panel drives the bingo caller, add and take back included', async ({ page, context }) => {
  // The exported panel ships without controlModel.ts and carries its own copy of the payload
  // rule, so `add` and `remove` had to be driven here as `set` was for the score board - and the
  // list box has to move with the press, or a later ✎ Update re-sends the board before the call.
  test.setTimeout(180_000);
  await openImportDoor(page, SHOW('bingo-board'));
  await finishIntoNewEditor(page);

  const { air, panel } = await casparPackageOnAir(page, context, 'http://caspar-bingo.local');
  const events = panel.locator('.events');
  const toCall = panel.locator('.field[data-key="f4"] input.num-input');
  const called = panel.locator('.field[data-key="f3"] textarea');
  const tile = (n: number) => air.locator(`[data-noacg-role~="called/${n}"]`);

  await panel.getByRole('button', { name: '▶ Play' }).click();
  await toCall.fill('7');
  await events.getByRole('button', { name: '⚡ Call it' }).click();
  await expect(tile(7)).toHaveClass(/imported-design-on/, { timeout: 10_000 });
  await expect(called).toHaveValue('7');
  await toCall.fill('12');
  await events.getByRole('button', { name: '⚡ Call it' }).click();
  await expect(tile(12)).toHaveClass(/imported-design-on/, { timeout: 10_000 });
  await expect(called).toHaveValue('7\n12');

  await events.getByRole('button', { name: '⚡ Take back' }).click();
  await expect(tile(12)).not.toHaveClass(/imported-design-on/, { timeout: 10_000 });
  await expect(tile(7)).toHaveClass(/imported-design-on/);
  await expect(called).toHaveValue('7');

  // A re-take sends the panel's own boxes, which is why the write-back matters.
  await panel.getByRole('button', { name: '✎ Update' }).click();
  await expect(tile(7)).toHaveClass(/imported-design-on/, { timeout: 10_000 });
  await expect(tile(12)).not.toHaveClass(/imported-design-on/);

  await panel.close();
  await air.close();
});

// ── WHAT ILLUSTRATOR REALLY WRITES, WALKED TO AIR (docs/GOALS.md NOW, items 1-3) ─────────────
//
// The two graphics the student demo runs, drawn the way Illustrator actually exports them rather
// than the way the shipped samples were typed: a quiz saved through SAVE AS (an internal DTD, an
// embedded SVG `<font>` subset, a CDATA-wrapped stylesheet, a picture positioned by its
// transform, hidden layers as `style="display:none;"`), and a scoreboard drawn as a LOWER THIRD
// on slanted `<polygon>` plates with embedded team logos. Both carry the one habit neither sample
// has: a kerned or accented word written as several `<tspan>` RUNS with the look on the runs and
// nothing on the `<text>`. Each test drives its behaviour on air and reads what the audience
// would notice: the words keep their drawn type, every line stays inside the plate it was drawn
// on, and nothing is logged as an error on the way.

const SAVE_AS_QUIZ = fileURLToPath(
  new URL('./fixtures/svg-corpus/illustrator-save-as-quiz-board.svg', import.meta.url),
);
const LOWER_THIRD_SCORE = fileURLToPath(
  new URL('./fixtures/svg-corpus/illustrator-scoreboard-lower-third.svg', import.meta.url),
);

/** Every console error and uncaught exception from the page and its frames, for the walk's
 *  closing "nothing went wrong on the way" claim. */
function consoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

type Rect = { left: number; top: number; right: number; bottom: number };

/** A layer's box on air, in the artwork's own px: the program renderer draws the design at its
 *  native 1920 wide and the stage scales the iframe, so the frame's own rectangles ARE design px. */
async function boxOnAir(air: FrameLocator, selector: string): Promise<Rect & { font: string }> {
  return air.locator(selector).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, font: getComputedStyle(el).fontSize };
  });
}

/** The fit runtime's own report of copy it could not make fit (`noacgTextOverflow`). */
async function overflowOnAir(air: FrameLocator): Promise<string[]> {
  return air.locator('svg').first().evaluate(() => {
    const w = window as unknown as { noacgTextOverflow?: () => string[] };
    return w.noacgTextOverflow ? w.noacgTextOverflow() : [];
  });
}

function expectInside(line: Rect, plate: Rect) {
  expect(line.left, 'left edge inside the plate').toBeGreaterThanOrEqual(plate.left);
  expect(line.right, 'right edge inside the plate').toBeLessThanOrEqual(plate.right);
  expect(line.top, 'top inside the plate').toBeGreaterThanOrEqual(plate.top);
  expect(line.bottom, 'bottom inside the plate').toBeLessThanOrEqual(plate.bottom);
}

test('an Illustrator SAVE AS quiz: the answers keep their type on air, lock and reveal work, and a long question stays on its card', async ({ page }) => {
  test.slow(); // the import, a production, a take, the three quiz verbs and an update
  const errors = consoleErrors(page);
  await openImportDoor(page, SAVE_AS_QUIZ);

  // The proposal reads the names through Illustrator's `_x20_` escapes and the hidden layers
  // through an inline display:none, which is how Save As writes an eye switched off.
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('quiz');
  await expect(page.getByTestId('map-svg-quiz-count')).toHaveValue('4');
  for (const [at, letter] of ['A', 'B', 'C', 'D'].entries()) {
    await expect(page.getByTestId(`map-svg-quiz-answer-${at}`)).toContainText(`Answer ${letter}`);
    await expect(page.getByTestId(`map-svg-quiz-selected-${at}`).locator('option:checked')).toContainText(`${letter} selected`);
  }
  await expect(page.getByTestId('map-svg-quiz-locked').locator('option:checked')).toContainText('Locked in');

  await intoProduction(page, 'Save As quiz', 'Demo Quiz');
  await settleDurableWrites(page);

  // The field order is the artwork's: the question, the four answers, the key and the pick. The
  // four drawn letter tiles are one letter each, so they start unticked and stay as drawn
  // (https://github.com/NoaCG/NoaCG-Studio/blob/745c6f2dcd9ce5e82cc6655c652e08f0568800fd/docs/backlog/one-layer-naming-system-for-every-graphic.md) - the same graphic the docs
  // example gets with its `static:` letters.
  await expect(page.getByTestId('cue-field-f0')).toHaveValue('Which Finnish city hosted the 1952 Summer Olympics?');
  await expect(page.getByTestId('cue-field-f2')).toHaveValue('Tampere');

  await page.getByTestId('cue-field-f5-opt-C').click();
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('action-log')).toContainText('Took');
  const air = page.frameLocator('[data-testid="program-stage"] iframe');
  await expect(air.locator('#f2')).toHaveText('Tampere');

  // THE KERNED ANSWER KEEPS ITS TYPE. "Tampere" was drawn as two runs, T and ampere, with the
  // fill, face and size on the RUNS; the first update() replaced them and the word fell back to
  // the bare <text>'s browser default - 16px black on a dark row, which read as "…" in the
  // wizard's own preview. Its neighbour, styled on the <text>, is the control.
  expect((await boxOnAir(air, '#f2')).font).toBe('38px');
  expect((await boxOnAir(air, '#f1')).font).toBe('38px');
  await expect(air.locator('#f2')).toHaveCSS('fill', 'rgb(255, 255, 255)');

  // Every answer sits inside the row it was drawn on, and the question inside its card.
  const rows: [string, Rect][] = [
    ['#f1', { left: 240, top: 520, right: 940, bottom: 630 }],
    ['#f2', { left: 980, top: 520, right: 1680, bottom: 630 }],
    ['#f3', { left: 240, top: 670, right: 940, bottom: 780 }],
    ['#f4', { left: 980, top: 670, right: 1680, bottom: 780 }],
  ];
  for (const [id, plate] of rows) expectInside(await boxOnAir(air, id), plate);
  const card: Rect = { left: 240, top: 150, right: 1680, bottom: 450 };
  expectInside(await boxOnAir(air, '#f0'), card);
  // The embedded picture is drawn where Illustrator placed it: a 64px image scaled by 1.25.
  const logo = await boxOnAir(air, '[data-name="Show logo"]');
  expect(Math.round(logo.right - logo.left)).toBe(80);

  // The operator's three verbs, reading the designer's own layers.
  await page.getByTestId('cue-pick-select-B').click();
  await expect(air.locator('[data-noacg-role~="answer.selected/B"]')).toHaveClass(/imported-design-on/);
  await page.getByRole('button', { name: /Lock it in/ }).click();
  await expect(air.locator('[data-noacg-role~="locked"]')).toHaveClass(/imported-design-on/);
  await page.getByRole('button', { name: 'Reveal correct', exact: true }).click();
  await expect(air.locator('[data-noacg-role~="answer.correct/C"]')).toHaveClass(/imported-design-on/);
  for (const row of ['A', 'B', 'D']) {
    await expect(air.locator(`[data-noacg-role~="answer.wrong/${row}"]`)).toHaveClass(/imported-design-on/);
  }

  // THE LONG-TEXT TAIL: a question twice the drawn length wraps inside the card, never past it.
  await page
    .getByTestId('cue-field-f0')
    .fill('Which Finnish city hosted the 1952 Summer Olympics, and in which month did the games open to the public?');
  await page.getByTestId('verb-update').click();
  await expect(air.locator('#f0')).toContainText('open to the public?');
  await expect.poll(async () => {
    const q = await boxOnAir(air, '#f0');
    return q.bottom - q.top;
  }).toBeGreaterThan(80);
  expectInside(await boxOnAir(air, '#f0'), card);
  expect(await overflowOnAir(air)).toEqual([]);

  expect(errors, 'nothing logged as an error on the whole walk').toEqual([]);
});

test('an Illustrator scoreboard LOWER THIRD on slanted plates: +1 and −1 play the drawn flash, and a long club name stays on its plate', async ({ page }) => {
  test.slow(); // the import, a production, a take, three presses and an update
  const errors = consoleErrors(page);
  await openImportDoor(page, LOWER_THIRD_SCORE);

  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('score');
  await expect(page.getByTestId('map-svg-score-count')).toHaveValue('2');
  for (const at of [0, 1]) {
    const n = at + 1;
    await expect(page.getByTestId(`map-svg-score-name-${at}`).locator('option:checked')).toHaveText(`Team ${n}`);
    await expect(page.getByTestId(`map-svg-score-figure-${at}`).locator('option:checked')).toHaveText(`Score ${n}`);
    await expect(page.getByTestId(`map-svg-score-flash-${at}`).locator('option:checked')).toHaveText(`Flash ${n} (hidden)`);
  }

  // A SLANTED PLATE IS A BOX. Illustrator writes it as a <polygon>, and the step used to know
  // only rectangles, so each club name read "no box of their own" on the plate it sits on. Now
  // each name is grouped under its own plate, with the too-long answer a scoreboard wants: stay
  // as drawn, because the audience sees it again with new names.
  for (const team of [/^Team 1$/, /^Team 2$/]) {
    const grow = boxGrowOf(page, await rowLabelled(page, team));
    await expect(grow).toHaveCount(1);
    await expect(grow).toHaveValue('shrink');
  }
  await expect(page.getByTestId('map-svg-fields')).not.toContainText('no box of their own');

  await intoProduction(page, 'Lower third score', 'Demo Match');
  await settleDurableWrites(page);
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('action-log')).toContainText('Took');
  const air = page.frameLocator('[data-testid="program-stage"] iframe');
  await expect(air.locator('#f0')).toHaveText('HAUKAT');

  // THE ACCENTED PERIOD KEEPS ITS TYPE. Illustrator split "2. ERÄ" into two runs at the Ä and
  // put the 22px face and the dark fill on the runs only - the quiz's kerned answer again,
  // arriving through a character rather than through kerning.
  const period = await boxOnAir(air, '#f4');
  expect(period.font).toBe('22px');
  expectInside(period, { left: 880, top: 980, right: 1040, bottom: 1016 });

  // Both logos are drawn: embedded pictures positioned by their transform alone.
  for (const name of ['Logo 1', 'Logo 2']) {
    const logo = await boxOnAir(air, `[data-name="${name}"]`);
    expect(Math.round(logo.right - logo.left)).toBe(64);
  }

  // One press is a point AND the flash the student drew; the correction takes both back.
  await page.getByTestId('cue-action-score1').click();
  await expect(air.locator('#f1')).toHaveText('1');
  await expect(air.locator('[data-noacg-role~="team.flash/1"]')).toHaveClass(/imported-design-on/);
  await page.getByTestId('cue-action-score2').click();
  await expect(air.locator('#f2')).toHaveText('1');
  await expect(air.locator('[data-noacg-role~="team.flash/2"]')).toHaveClass(/imported-design-on/);
  await expect(air.locator('[data-noacg-role~="team.flash/1"]')).not.toHaveClass(/imported-design-on/);
  await page.getByTestId('cue-action-unscore2').click();
  await expect(air.locator('#f2')).toHaveText('0');
  await expect(air.locator('[data-noacg-role~="team.flash/2"]')).not.toHaveClass(/imported-design-on/);

  // THE LONG-TEXT TAIL: a club name three times the drawn one stays on its own slanted plate,
  // clear of the logo drawn before it and of the score block after it.
  await page.getByTestId('cue-field-f0').fill('KIEKKO-ESPOO AKATEMIA');
  await page.getByTestId('verb-update').click();
  await expect(air.locator('#f0')).toHaveText('KIEKKO-ESPOO AKATEMIA');
  expectInside(await boxOnAir(air, '#f0'), { left: 280, top: 880, right: 810, bottom: 980 });
  expect(await overflowOnAir(air)).toEqual([]);

  expect(errors, 'nothing logged as an error on the whole walk').toEqual([]);
});

test('a slanted polygon plate told to get wider grows by its points and keeps its slant', async ({ page }, testInfo) => {
  test.slow(); // the import, a production, a take and an update
  const errors = consoleErrors(page);
  // A name strap on ONE slanted plate, the shape the scoreboard's club plates are, with nothing
  // drawn beside the name - a name with a crest beside it is PENNED and rightly never grows.
  const svg = `<?xml version="1.0" encoding="utf-8"?>
<!-- Generator: Adobe Illustrator 28.6.0, SVG Export Plug-In . SVG Version: 6.00 Build 0)  -->
<svg version="1.1" id="Layer_1" xmlns="http://www.w3.org/2000/svg" x="0px" y="0px" viewBox="0 0 1920 1080" xml:space="preserve">
<style type="text/css">
	.st0{fill:#0E1116;}
	.st1{fill:#FFFFFF;}
	.st2{font-family:'Archivo-Bold';}
	.st3{font-size:44px;}
</style>
<g id="Strap">
	<polygon class="st0" points="200,860 760,860 740,960 180,960 	"/>
</g>
<text id="Name" transform="matrix(1 0 0 1 240 925)" class="st1 st2 st3">Aino Virtanen</text>
</svg>`;
  const file = testInfo.outputPath('slanted-name-strap.svg');
  writeFileSync(file, svg);
  await openImportDoor(page, file);
  // A lone slanted plate is a lower third's panel like any rectangle, so the step offers it the
  // growth a lower third gets.
  const grow = boxGrowOf(page, await rowLabelled(page, /^Name$/));
  await expect(grow).toHaveCount(1);
  await grow.selectOption('grow-x');
  await intoProduction(page, 'Growing plate', 'Demo Growth');
  await settleDurableWrites(page);
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('action-log')).toContainText('Took');
  const air = page.frameLocator('[data-testid="program-stage"] iframe');
  const plate = air.locator('#Strap polygon');
  const points = async () =>
    ((await plate.getAttribute('points')) ?? '')
      .trim()
      .split(/\s+/)
      .map((p) => p.split(',').map(Number));
  const before = await points();

  await page.getByTestId('cue-field-f0').fill('Aino Virtanen-Lindqvist, Helsinki');
  await page.getByTestId('verb-update').click();
  await expect(air.locator('#f0')).toHaveText('Aino Virtanen-Lindqvist, Helsinki');
  await expect.poll(async () => (await points())[1][0]).toBeGreaterThan(before[1][0]);
  const after = await points();
  // The two right-hand corners moved by the same amount, so the slant is the one drawn, and the
  // left-hand corners did not move at all.
  expect(after[1][0] - before[1][0]).toBeCloseTo(after[2][0] - before[2][0], 1);
  expect(after[0][0]).toBeCloseTo(before[0][0], 1);
  expect(after[3][0]).toBeCloseTo(before[3][0], 1);
  // The name is on the plate as it now stands, and the plate stops inside the frame.
  const grown = await plate.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  });
  expect((await boxOnAir(air, '#f0')).right).toBeLessThanOrEqual(grown.right);
  expect(grown.right).toBeLessThanOrEqual(1920);

  expect(errors, 'nothing logged as an error on the whole walk').toEqual([]);
});

// THE EXPORT AS SAFETY NET, AND TWO DEFAULTS OF THE ONE NAMING SYSTEM
// (https://github.com/NoaCG/NoaCG-Studio/blob/745c6f2dcd9ce5e82cc6655c652e08f0568800fd/docs/backlog/one-layer-naming-system-for-every-graphic.md). A quiz saved with Illustrator's
// Export As arrives with its answers and NONE of its hidden moments (measured on 30.1,
// https://github.com/NoaCG/NoaCG-Studio/blob/745c6f2dcd9ce5e82cc6655c652e08f0568800fd/docs/backlog/illustrator-export-as-drops-hidden-layers.md); the wizard still picks Quiz, and
// used to say nothing. Now the step says, in one place, that Export As leaves hidden layers out.
// The same file carries the two shapes a student's own drawing has: letters that are one
// character each and were never named `static:`, which start unticked and are listed last; and
// an unnamed text inside a layer called Question, whose group used to be offered as a drawn
// moment called "Question 2" in every picker.
test('a type with no hidden layers is told about Export As, letter tiles start unticked and last, and a text wrapper is not a moment', async ({ page }, testInfo) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080">
  <g id="Board"><rect x="360" y="140" width="1200" height="800" fill="#111"/></g>
  <g id="Letters">
    <text x="466" y="438" font-family="Arial" font-size="34" fill="#f6a623">A</text>
    <text x="466" y="558" font-family="Arial" font-size="34" fill="#f6a623">B</text>
  </g>
  <g id="Question"><text x="960" y="280" font-family="Arial" font-size="50" fill="#fff" text-anchor="middle">Which planet is closest to the Sun?</text></g>
  <text id="Answer_A" data-name="Answer A" x="530" y="438" font-family="Arial" font-size="34" fill="#fff">Mercury</text>
  <text id="Answer_B" data-name="Answer B" x="530" y="558" font-family="Arial" font-size="34" fill="#fff">Venus</text>
</svg>`;
  const file = testInfo.outputPath('export-as-quiz.svg');
  writeFileSync(file, svg);
  await openImportDoor(page, file);

  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('quiz');
  const note = page.getByTestId('map-svg-hidden-missing');
  await expect(note).toBeVisible();
  await expect(note).toContainText('Export As');
  await expect(note).toContainText('Save a Copy');

  // The two letters are furniture: unticked, after the fields, their words left as drawn.
  const rows = page.getByTestId('map-svg-fields').locator('.map-svg-row');
  await expect(page.getByTestId('map-svg-fields')).toContainText('3 of 5');
  await expect(rows.nth(0).locator('input[type="checkbox"]')).toBeChecked();
  await expect(rows.nth(3).locator('input[type="checkbox"]')).not.toBeChecked();
  await expect(rows.nth(4).locator('input[type="checkbox"]')).not.toBeChecked();
  await expect(rows.nth(3)).toContainText('stays as drawn');

  // The text alone in the Question layer IS the question, and the layer is not also a drawing.
  await expect(page.getByTestId('map-svg-quiz-question').locator('option:checked')).toHaveText('Question');
  await expect(page.getByTestId('map-svg-quiz-selected-0').locator('option', { hasText: 'Question' })).toHaveCount(0);
});

// THE FILES THE PUBLIC DOCS HAND OUT (public/docs/examples/), which is what a student downloads
// from the Graphics page and what the demo imports on the live site. The shipped samples above
// are walked already; these two are separate files with their own layer names (Team A / Score A,
// a `static:` letter column), and nothing walked them past the docs page's own link check.
const DOCS_QUIZ = fileURLToPath(new URL('../public/docs/examples/quiz.svg', import.meta.url));
const DOCS_SCORE = fileURLToPath(new URL('../public/docs/examples/scoreboard.svg', import.meta.url));

test('the docs example quiz imports as a quiz and runs select, lock and reveal with every line on its row', async ({ page }) => {
  test.slow(); // the import, a production, a take, the three quiz verbs and an update
  const errors = consoleErrors(page);
  await openImportDoor(page, DOCS_QUIZ);
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('quiz');
  await expect(page.getByTestId('map-svg-quiz-count')).toHaveValue('4');
  // The letter column is `static:` - drawn, never an operator field.
  await expect(page.getByTestId('map-svg-fields')).toContainText('5 of 9');
  // The file carries its hidden moments, so nothing warns about Export As.
  await expect(page.getByTestId('map-svg-hidden-missing')).toHaveCount(0);
  await intoProduction(page, 'Docs quiz', 'Docs Quiz Night');
  await settleDurableWrites(page);

  await page.getByTestId('cue-field-f5-opt-A').click();
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('action-log')).toContainText('Took');
  const air = page.frameLocator('[data-testid="program-stage"] iframe');
  await expect(air.locator('#f1')).toHaveText('Mercury');

  const rows: [string, Rect][] = [
    ['#f1', { left: 420, top: 380, right: 1500, bottom: 472 }],
    ['#f2', { left: 420, top: 500, right: 1500, bottom: 592 }],
    ['#f3', { left: 420, top: 620, right: 1500, bottom: 712 }],
    ['#f4', { left: 420, top: 740, right: 1500, bottom: 832 }],
  ];
  for (const [id, plate] of rows) expectInside(await boxOnAir(air, id), plate);

  await page.getByTestId('cue-pick-select-C').click();
  await expect(air.locator('[data-noacg-role~="answer.selected/C"]')).toHaveClass(/imported-design-on/);
  await page.getByRole('button', { name: /Lock it in/ }).click();
  await expect(air.locator('[data-noacg-role~="locked"]')).toHaveClass(/imported-design-on/);
  await page.getByRole('button', { name: 'Reveal correct', exact: true }).click();
  await expect(air.locator('[data-noacg-role~="answer.correct/A"]')).toHaveClass(/imported-design-on/);
  await expect(air.locator('[data-noacg-role~="answer.wrong/C"]')).toHaveClass(/imported-design-on/);

  // THE LONG-TEXT TAIL: a question twice the drawn length stays on the board, above the rows.
  await page
    .getByTestId('cue-field-f0')
    .fill('Which planet in our solar system is closest to the Sun, and how long is its year?');
  await page.getByTestId('verb-update').click();
  await expect(air.locator('#f0')).toContainText('how long is its year?');
  expectInside(await boxOnAir(air, '#f0'), { left: 360, top: 148, right: 1560, bottom: 380 });
  expect(await overflowOnAir(air)).toEqual([]);

  expect(errors, 'nothing logged as an error on the whole walk').toEqual([]);
});

test('the docs example scoreboard imports as a score tracker, +1 raises the drawn goal flag, and a long name stays on the board', async ({ page }) => {
  test.slow(); // the import, a production, a take, three presses and an update
  const errors = consoleErrors(page);
  await openImportDoor(page, DOCS_SCORE);
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('score');
  await expect(page.getByTestId('map-svg-score-count')).toHaveValue('2');
  await intoProduction(page, 'Docs scoreboard', 'Docs Match');
  await settleDurableWrites(page);
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('action-log')).toContainText('Took');
  const air = page.frameLocator('[data-testid="program-stage"] iframe');
  await expect(air.locator('#f1')).toHaveText('2');
  // The tracker runs several state groups at once, and its chip reads the author's state NAMES
  // only - never the machine's group ids ("main: On air · flag: No flag · result: Live").
  const chip = page.getByTestId('machine-state-chip');
  await expect(chip).toHaveText(/ · /);
  await expect(chip).not.toContainText(':');
  // Both bands of the cue editor are headed by their team, however the designer ordered the
  // fields - one of them used to read "Side B" beside the other team's name.
  // The keys are read off the rendered editor (A/B for lettered sides, 1/2 for numbered rows),
  // because what matters is the heading, not which alphabet the file happens to use.
  const bandLabels = page.locator('[data-testid^="cue-band-label-"]:not([data-testid="cue-band-label-shared"])');
  await expect(bandLabels).toHaveCount(2);
  for (const label of await bandLabels.all()) {
    await expect(label).not.toHaveText(/^(Side|Row) /);
    await expect(label).not.toHaveText(/^-?\d+$/);
  }

  await page.getByTestId('cue-action-score1').click();
  await expect(air.locator('#f1')).toHaveText('3');
  await expect(air.locator('[data-noacg-role~="team.flash/1"]')).toHaveClass(/imported-design-on/);
  await page.getByTestId('cue-action-unscore1').click();
  await expect(air.locator('#f1')).toHaveText('2');
  await expect(air.locator('[data-noacg-role~="team.flash/1"]')).not.toHaveClass(/imported-design-on/);
  await page.getByTestId('cue-action-score2').click();
  await expect(air.locator('#f2')).toHaveText('2');
  await expect(air.locator('[data-noacg-role~="team.flash/2"]')).toHaveClass(/imported-design-on/);

  // THE LONG-TEXT TAIL: the home name stays in its half of the board, clear of the score.
  await page.getByTestId('cue-field-f0').fill('KIEKKO-ESPOO AKATEMIA');
  await page.getByTestId('verb-update').click();
  await expect(air.locator('#f0')).toContainText('AKATEMIA');
  expectInside(await boxOnAir(air, '#f0'), { left: 80, top: 60, right: 330, bottom: 144 });
  // It fits, and the operator is told that it is small: under the smallest readable size (24 px).
  const painted = await air.locator('#f0').evaluate((el) => parseFloat(getComputedStyle(el).fontSize) * ((el as unknown as SVGTextElement).getScreenCTM()!.a / (document.querySelector('svg')!.getBoundingClientRect().width / 1920)));
  expect(painted).toBeLessThan(24);
  expect(await overflowOnAir(air)).toEqual(['f0']);

  expect(errors, 'nothing logged as an error on the whole walk').toEqual([]);
});

// A LONG QUIZ QUESTION WRAPS INSIDE THE BAND THE STUDENT DREW IT IN, and shrinks only when the
// wrapped block still does not fit (docs/TEXT_BOX_BINDING.md, rule 1: grow the box before you
// shrink the type - and a quiz box does not grow, so the room already drawn is the room).
//
// Both docs examples draw the question in the part of the board ABOVE the answer rows. The rows
// are plates inside the same box, and the ladder used to read the question as composed against
// the top of the whole board with the rows closing it off below - no room of its own at all - so
// a question twice the drawn length went straight to one line at the 55% floor. The space the
// question owns is the band between the board's top furniture and the first row plate.
// The lower-third quiz the docs handed out until 2026-09-22, kept as a fixture (e2e/fixtures/README.md).
const DOCS_QUIZ_LT = fileURLToPath(new URL('./fixtures/illustrator-quiz-lower-third.svg', import.meta.url));

/** The value a bound layer shows on air, read the way the fit runtime reads it back (svgFitValue).
 *  A wrapped block is one tspan per line, and its textContent joins them with NOTHING between, so
 *  a break between "made" and "of?" reads "madeof?" although both words are painted, each on its
 *  own line. Where the break falls depends on the face the machine has, so CI and a laptop differ. */
async function valueOnAir(air: FrameLocator, selector: string): Promise<string> {
  return air.locator(selector).evaluate((el) => {
    const lines = el.querySelectorAll(':scope > tspan[data-noacg-line]');
    return lines.length ? Array.from(lines, (t) => t.textContent ?? '').join(' ') : (el.textContent ?? '');
  });
}

/** The question on air: its box in design px, its size, and how many lines it was painted on. */
async function questionOnAir(air: FrameLocator, selector: string) {
  const box = await boxOnAir(air, selector);
  const lines = await air.locator(`${selector} tspan[data-noacg-line]`).count();
  return { ...box, size: parseFloat(box.font), lines: Math.max(1, lines) };
}

/** Into a production and on air, the question field found by the value the designer drew. */
async function quizOnAir(page: Page, fixture: string, graphic: string, production: string, drawn: string) {
  await openImportDoor(page, fixture);
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('quiz');
  await intoProduction(page, graphic, production);
  await settleDurableWrites(page);
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('action-log')).toContainText('Took');
  const fields = page.locator('input[data-testid^="cue-field-f"], textarea[data-testid^="cue-field-f"]');
  let field = '';
  for (let i = 0; i < (await fields.count()); i++) {
    if ((await fields.nth(i).inputValue()) === drawn) field = (await fields.nth(i).getAttribute('data-testid')) ?? '';
  }
  expect(field, 'the question is an operator field').not.toBe('');
  const id = `#${field.replace('cue-field-', '')}`;
  const air = page.frameLocator('[data-testid="program-stage"] iframe');
  await expect(air.locator(id)).toHaveText(drawn);
  const ask = async (value: string) => {
    await page.getByTestId(field).fill(value);
    await page.getByTestId('verb-update').click();
    // EVERY WORD ARRIVES, with every space, wherever the lines break - compared whole rather than
    // by its tail, because the tail is exactly what a break can split. The operator's field keeps
    // the typed value too, so nothing on the way to air or back dropped a space.
    await expect.poll(() => valueOnAir(air, id)).toBe(value);
    await expect(page.getByTestId(field)).toHaveValue(value);
    // The ladder settles on the update and may settle again when the face has loaded, so the
    // answer is read once two samples a beat apart agree on the lines and the size.
    let last = '';
    await expect
      .poll(async () => {
        const now = await questionOnAir(air, id);
        const key = `${now.lines}@${now.size}`;
        const settled = key === last;
        last = key;
        return settled;
      }, { intervals: [250] })
      .toBe(true);
    const q = await questionOnAir(air, id);
    // A frame of the program stage per length, for a human to look at (NOACG_SHOTS, above).
    if (SHOTS) {
      await page
        .getByTestId('program-stage')
        .screenshot({ path: `${SHOTS}/${nodePath.basename(fixture, '.svg')}-${value.length}.png` });
    }
    return q;
  };
  return { air, id, ask };
}

test('a long question on the docs example quiz wraps at its drawn size in the band above the rows', async ({ page }) => {
  test.slow(); // the import, a production, a take and three updates
  const errors = consoleErrors(page);
  const { air, id, ask } = await quizOnAir(page, DOCS_QUIZ, 'Docs quiz wraps', 'Docs Wrap Night', 'Which planet is closest to the Sun?');
  const drawn = await questionOnAir(air, id);
  expect(drawn.size).toBe(50);
  expect(drawn.lines).toBe(1);
  // The band the question owns: under the board's amber rule, over the first row plate.
  const band: Rect = { left: 360, top: 148, right: 1560, bottom: 380 };

  // TWICE THE DRAWN LENGTH: two lines at the drawn 50px, never one line at the floor.
  const twice = await ask('Which planet in our solar system is closest to the Sun, and how long is its year?');
  expect(twice.lines).toBe(2);
  expect(twice.size).toBe(50);
  expectInside(twice, band);
  // Still centred in the band, the way it was drawn, rather than sliding down onto the rows.
  expect(Math.abs((twice.top + twice.bottom) / 2 - (band.top + band.bottom) / 2)).toBeLessThan(12);
  expect(await overflowOnAir(air)).toEqual([]);

  // THREE TIMES: a third line, and only then a little smaller - never past the 55% floor.
  const thrice = await ask(
    'Which planet in our solar system is closest to the Sun, how long does its year last in Earth days, and what is its surface made of?',
  );
  expect(thrice.lines).toBe(3);
  expect(thrice.size).toBeGreaterThan(50 * 0.55);
  expectInside(thrice, band);
  expect(await overflowOnAir(air)).toEqual([]);

  // A short question goes back to one line at the drawn size.
  const short = await ask('Which planet is red?');
  expect(short.lines).toBe(1);
  expect(short.size).toBe(50);
  expectInside(short, band);

  expect(errors, 'nothing logged as an error on the whole walk').toEqual([]);
});

test('a long question on the docs example LOWER-THIRD quiz wraps above its answer rows rather than shrinking onto one line', async ({ page }) => {
  test.slow(); // the import, a production, a take and two updates
  const errors = consoleErrors(page);
  const { air, id, ask } = await quizOnAir(page, DOCS_QUIZ_LT, 'Docs lower quiz wraps', 'Docs Lower Wrap', 'Which planet is closest to the Sun?');
  const drawn = await questionOnAir(air, id);
  expect(drawn.size).toBe(40);
  // Under the board's amber rule, over the first row of answer plates.
  const band: Rect = { left: 160, top: 776, right: 1760, bottom: 866 };
  expectInside(drawn, band);

  // TWICE THE DRAWN LENGTH still fits one line of this wide board at the drawn size.
  const twice = await ask('Which planet in our solar system is closest to the Sun, and how long is its year?');
  expect(twice.lines).toBe(1);
  expect(twice.size).toBe(40);
  expectInside(twice, band);

  // FOUR TIMES. One line would need about 60% of the drawn size; two lines fit the band at a
  // larger size than that, so the ladder wraps rather than shrinking the question onto one line.
  const long = await ask(
    'Which planet in our solar system is closest to the Sun, how long does its year last in Earth days, and what is its surface made of?',
  );
  expect(long.lines).toBe(2);
  expect(long.size).toBeGreaterThan(40 * 0.6);
  expectInside(long, band);
  expect(await overflowOnAir(air)).toEqual([]);

  expect(errors, 'nothing logged as an error on the whole walk').toEqual([]);
});
