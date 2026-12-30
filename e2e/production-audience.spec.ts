// covers: src/components/home/{ProductionAudienceWorkspace,InteractionQuestions,OpenAnswers,AudienceQuestions,StripActions}.tsx
// covers: src/model/questions.ts, src/model/questionOrder.ts, src/control/hiddenQuestions.ts, src/control/questionStaging.ts, src/model/questionRows.ts, src/model/quizCues.ts, src/model/leaderboard.ts
// covers: src/components/home/{ProductionPage,CueRundown,PlayoutMonitors,ServerCueEditor,RailResizer}.tsx
// covers: src/components/home/CueEditor.tsx
// focus
//
// The readable audience name is minted by the publish path but READ on the audience surfaces, and
// rules union rather than shadowing - so this adds to the `src/control/` covers line.
// covers: src/control/joinName.ts
// covers: src/control/messageStaging.ts, src/control/answerStaging.ts, src/control/resultStaging.ts, src/control/resultFollow.ts, src/control/leaderboardStaging.ts, src/control/voteCountWords.ts, src/control/voteMark.ts, src/control/eventLog.ts, src/control/webLockLead.ts
//
// The AUDIENCE plane (docs/INTERACTIVE_PLAYOUT_PLAN.md Phase 5). Its whole workflow runs on
// the local provider, so the offline suite really does cover it - which is why the seam was
// built before the backend.
// covers: src/audience/**
//
// The public join page is its own MPA entry, so it needs its own mapping: a change to
// join.html or src/join/ touches no module the app imports, and would otherwise map to
// nothing at all.
// covers: {join.html,src/join/**}
// covers: src/control/playoutSession.ts, src/control/productionDataSession.ts, src/components/home/useStorePart.ts
// covers: src/components/home/ProductionShell.tsx
// covers: src/control/cueDraft.ts
// covers: src/control/{graphicVerbs,verbView,verbDispatch,airState,takeBlockers}.ts
// covers: docs/svg-samples/poll.svg

import { test, expect, type Locator, type Page } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent } from './_create';
import { openWorkspace } from './_workspace';
import { awaitDurableReady, settleDurableWrites } from './_durable';
import { armStorageFailure, fillStorage, freeStorage, refuseNextProductionSave } from './_storage';
import { addQuestion, addRating, addResults, fillOptions, goLive, moreWaysIn, questionRow, simulateArrivals, stopLive } from './_interaction';
import { letPass } from './_clock';
import { qrReader } from './_qr';
import { installDoor } from './_door';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dropSvg, intoExistingProduction, intoProduction } from './_svg-import';

/** The shipped practice vote board (docs/svg-samples/poll.svg), walked by the room's path below. */
const POLL_SVG = fileURLToPath(new URL('../docs/svg-samples/poll.svg', import.meta.url));

// This file serves documents the app does not boot; they need the door too (e2e/_door.ts).
test.beforeEach(({ context }) => installDoor(context));

// The production AUDIENCE workspace (docs/INTERACTIVE_PLAYOUT_PLAN.md, Phase 5).
//
// It runs on the LOCAL provider — in memory, with a submission simulator — which is exactly why
// this whole workflow is drivable offline. That was the point of building the seam first: what
// is pinned here is the moderation workflow itself, and the Supabase provider will be a second
// implementation of an interface these specs have already exercised.
//
// THE RULE THE SPECS EXIST FOR: nothing a viewer wrote reaches Program without an operator
// pressing Take. "Prepare cue on <graphic>" makes a CUE and stops (the view is called Interaction,
// docs/work-specs/interaction/spec.md; its route is still `audience`).

async function productionFor(page: Page, name: string): Promise<string> {
  return openProductionWithCurrent(page, name);
}

/** Paste a message into Interaction, as an operator copying it from a chat window. */
async function paste(workspace: Page, body: string, name = ''): Promise<void> {
  if (name) await workspace.getByTestId('message-paste-name').fill(name);
  await workspace.getByTestId('message-paste-body').fill(body);
  await workspace.getByTestId('message-paste-add').click();
}

/** Prepare a row, choosing where messages go when the production has not been told yet. */
async function prepare(row: Locator, on?: string): Promise<void> {
  await row.getByTestId('audience-prepare').click();
  if (on) await row.getByTestId('audience-choose-graphic').filter({ hasText: on }).click();
}

/** A row's menu item: Approve and Shortlist sit one press away. */
async function fromMenu(workspace: Page, row: Locator, item: string): Promise<void> {
  await row.getByTestId('audience-more').click();
  await workspace.getByTestId(item).click();
}

test('the audience workflow: arrive, edit a broadcast version, approve, prepare a cue, air it', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'House Q&A' });
  await productionFor(page, 'Phone In');

  const audience = await openWorkspace(page, 'audience');
  expect(audience.url()).toContain('/audience');
  await expect(audience.getByTestId('audience-empty')).toBeVisible();

  // Three arrive.
  await simulateArrivals(audience);
  const rows = audience.locator('.pd-aud-row');
  await expect(rows).toHaveCount(3);
  await expect(audience.getByTestId('audience-filter-inbox')).toContainText('(3)');

  // ── The BROADCAST version is editable and the ORIGINAL is not. ──
  const first = rows.first();
  const sent = await first.getByTestId('audience-edit-body').inputValue();
  await first.getByTestId('audience-edit-body').fill('Tidied for air');
  await expect(first.getByTestId('audience-show-original')).toBeVisible();
  await first.getByTestId('audience-show-original').click();
  // What was actually sent is still there, word for word — an edit is a tidy-up, never a
  // rewrite of the record.
  await expect(first.getByTestId('audience-original')).toContainText(sent);

  // Anonymise replaces the name on air and leaves the record alone.
  await first.getByTestId('audience-anonymize').check();
  await expect(first.locator('.pd-aud-author')).toHaveText('Anonymous');
  await expect(first.getByTestId('audience-original')).not.toContainText('Anonymous');

  // ── Approve, shortlist, reject: three different verdicts, three different lists. ──
  await fromMenu(audience, rows.nth(1), 'audience-shortlist');
  await rows.nth(2).getByTestId('audience-reject').click();
  await expect(audience.getByTestId('audience-filter-shortlist')).toContainText('(1)');
  await audience.getByTestId('audience-filter-inbox').click();
  await expect(rows).toHaveCount(2); // the rejected one has left the inbox

  // ── The ONE exit: a cue on the rundown, on the graphic the operator CHOSE. Nothing has aired. ──
  await audience.getByTestId('audience-filter-all').click();
  await prepare(audience.locator('.pd-aud-row').first(), 'House Q&A');
  await expect(audience.getByTestId('audience-note')).toContainText('airs when you Take it');
  // The choice is remembered and named on every button from now on.
  await expect(audience.getByTestId('message-target')).toHaveValue(/.+/);
  await expect(audience.locator('.pd-aud-row').nth(1).getByTestId('audience-prepare')).toHaveText('Prepare cue on House Q&A');
  await expect(audience.locator('.pd-aud-row').first().getByTestId('audience-used')).toBeVisible();

  // The cue was written by the WORKSPACE tab, so it has to be durable before the Playout tab -
  // which never left the screen - can be asked about it.
  await settleDurableWrites(audience);
  await expect(page.getByTestId('live-cue-chip')).toContainText('nothing on air');
  const cue = page.locator('.pd-cue', { hasText: 'Tidied for air' }).first();
  await expect(cue).toBeVisible();
  await cue.click();

  // Now the operator airs it, deliberately — and the edited text is what goes out.
  const program = page.frameLocator('[data-testid="program-stage"] iframe');
  await page.getByTestId('verb-take').click();
  await expect(program.locator('body')).toContainText('Tidied for air');
});

test('the audience workspace survives a workspace round trip and a reload', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'House Q&A' });
  await productionFor(page, 'Round Trip');
  const audience = await openWorkspace(page, 'audience');
  await simulateArrivals(audience);
  await expect(audience.locator('.pd-aud-row')).toHaveCount(3);

  // THE ROUND TRIP IS INSIDE THE WORKSPACE'S OWN TAB now. Playout is a button there and
  // navigates in place (it is the surface this tab would keep); coming back is history, not a
  // second link, because opening the link again would be a NEW tab and a new provider - which
  // would prove nothing about surviving anything.
  await audience.getByTestId('tab-playout').click();
  await expect(audience.getByTestId('production-verbs')).toBeVisible();
  await audience.goBack();
  await expect(audience.getByTestId('production-audience')).toBeVisible();
  await expect(audience.locator('.pd-aud-row')).toHaveCount(3);

  // A RELOAD keeps what the operator pasted and drops what was simulated (data-sources C0,
  // localAudience.ts): a forgotten inbox lost the operator's own work, and a rehearsal's invented
  // questions must never accumulate.
  await paste(audience, 'Kept across a reload', 'Ana');
  await expect(audience.locator('.pd-aud-row')).toHaveCount(4);
  await audience.reload();
  await expect(audience.getByTestId('production-audience')).toBeVisible();
  const kept = audience.locator('.pd-aud-row');
  await expect(kept).toHaveCount(1);
  await expect(kept.locator('.pd-aud-body')).toHaveText('Kept across a reload');
  await expect(kept.getByTestId('audience-provenance')).toHaveText('Pasted');
});

test('the viewer preview is the join page itself, and it follows the live question', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'House Q&A' });
  await productionFor(page, 'Preview');
  const audience = await openWorkspace(page, 'audience');

  await audience.getByTestId('audience-preview-details').locator('summary').click();
  const preview = audience.getByTestId('audience-preview');
  // With no question live, phones show the waiting text, in the words a viewer reads.
  await expect(preview).toContainText('Not taking part right now');

  // Going live changes what the room sees: an Open question takes a sentence...
  await addQuestion(audience, 'open', 'What should we ask the coach?');
  await goLive(audience, 'What should we ask the coach?');
  await expect(preview.locator('.nj-prompt')).toHaveText('What should we ask the coach?');
  await expect(preview).toContainText('Your answer');

  // ...and a Multiple choice one takes a tap, closing the Open one.
  await addQuestion(audience, 'choice', 'Who wins?', ['Home', 'Away']);
  await goLive(audience, 'Who wins?');
  await expect(preview.locator('.nj-opt')).toHaveCount(2);
  await expect(questionRow(audience, 'What should we ask the coach?').getByTestId('question-live')).toHaveCount(0);

  // READ-ONLY: an operator's preview must not be able to put words in the audience's mouth.
  await stopLive(audience, 'Who wins?');
  await goLive(audience, 'What should we ask the coach?');
  await preview.locator('textarea').fill('Not from the operator, thanks');
  await preview.locator('.nj-send').click();
  await expect(preview).toContainText('Send from a phone');
  await expect(audience.locator('.pd-aud-row')).toHaveCount(0);
});

test('the page settings reach the phone preview: the title and waiting text, and the look', async ({ page }) => {
  // interaction spec D4, AC-6 (journey for the settings): Join's page settings are a title (empty
  // = the production name) and the waiting text. Unpublished, the preview takes them, and the
  // look, straight from the production; published, they reach phones on the next read
  // (e2e/configured/audience-live.spec.ts).
  await bootstrapGraphic(page, { name: 'House Q&A' });
  const showId = await productionFor(page, 'Settings Night');
  const audience = await openWorkspace(page, 'audience');
  // Unpublished, Join offers Publish where the code will be (AC-8) and no code yet.
  await expect(audience.getByTestId('join-unpublished')).toBeVisible();
  await expect(audience.getByTestId('join-qr')).toHaveCount(0);
  await audience.getByTestId('audience-preview-details').locator('summary').click();
  const preview = audience.getByTestId('audience-preview');
  await expect(preview.locator('.nj-title')).toHaveText('Settings Night');
  await expect(preview.locator('.nj-waiting')).toHaveText(/^Not taking part right now/);

  const title = audience.getByTestId('join-page-title');
  const waiting = audience.getByTestId('join-page-waiting');
  await expect(title).toHaveAttribute('placeholder', 'Settings Night');
  await title.fill('Quiz Night');
  await waiting.fill('Back after the break');
  await waiting.press('Enter');
  await expect(preview.locator('.nj-title')).toHaveText('Quiz Night');
  await expect(preview.locator('.nj-waiting')).toHaveText('Back after the break');

  // Saved with the production: a reload keeps both.
  await settleDurableWrites(audience);
  await audience.reload();
  await expect(audience.getByTestId('join-page-title')).toHaveValue('Quiz Night');
  await expect(audience.getByTestId('join-page-waiting')).toHaveValue('Back after the break');
  await audience.getByTestId('audience-preview-details').locator('summary').click();
  await expect(preview.locator('.nj-title')).toHaveText('Quiz Night');

  // Emptied, the defaults come back.
  await audience.getByTestId('join-page-title').fill('');
  await audience.getByTestId('join-page-title').blur();
  await expect(preview.locator('.nj-title')).toHaveText('Settings Night');
  const stored = await audience.evaluate(async (id) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return loadShows().find((s) => s.id === id)?.joinPage ?? null;
  }, showId);
  expect(stored).toEqual({ waiting: 'Back after the break' });
});

test('a Join card cue takes its place and size from the cue editor', async ({ page }) => {
  // interaction spec AC-11: the Join card is an ordinary cue, so the cue editor's Place and Size
  // move it like any other. Adding it from Interaction needs a published link (the configured
  // walk presses that button); here it is added the way that button adds it, with a link.
  await page.setViewportSize({ width: 1600, height: 900 });
  await bootstrapGraphic(page, { name: 'House Q&A' });
  const showId = await productionFor(page, 'Join Card Night');
  await page.evaluate(async (id) => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { buildDraftTemplate, initialDraft, mergeDraft } = await __noacgImport('/src/components/wizard/draft.ts');
    const { addGraphicToShow } = await __noacgImport('/src/model/shows.ts');
    const variant = variantById('jc01')!;
    const lines = variant.suggestedLines.map((l) => (l.title === 'Join link' ? { ...l, sample: 'https://noacg.studio/j/join-card-night' } : { ...l }));
    addGraphicToShow(id, buildDraftTemplate(variant, mergeDraft(initialDraft(), { variantId: variant.id, lines })), {});
    window.dispatchEvent(new Event('spx-data-changed'));
    await new Promise((r) => setTimeout(r));
  }, showId);
  const cue = page.locator('.pd-cue', { hasText: 'House Join Card' }).first();
  await expect(cue).toBeVisible();
  await cue.click();
  const frame = async () =>
    JSON.parse((await page.locator('[data-testid="production-preview"] iframe[title="Cue preview"]').first().getAttribute('data-appearance')) ?? '{"frame":null}').frame as { dx: number; dy: number; s: number } | null;
  const summary = page.getByTestId('cue-adjust-summary');
  await expect(summary).toHaveText(/as designed/);
  await page.getByTestId('cue-adjust-toggle').click();
  await expect(page.getByTestId('adjust-floor')).toHaveText(/smallest text \d/, { timeout: 15_000 });
  // The card is designed bottom-right; Place moves it top-left, and Size makes it larger.
  await page.getByTestId('adjust-place-tl').click();
  await expect(summary).toHaveText(/top-left/);
  await expect.poll(async () => (await frame())?.dx ?? 0).toBeLessThan(-400);
  await page.getByTestId('adjust-larger').click();
  await expect(page.getByTestId('adjust-size')).toHaveValue('105');
  await expect.poll(async () => (await frame())?.s ?? 1).toBeGreaterThan(1);
  // Nothing reaches PROGRAM by being placed.
  expect(await page.locator('[data-testid="program-stage"] iframe').first().getAttribute('data-appearance')).toBeNull();
  // The card on PREVIEW still carries its code.
  await expect(page.frameLocator('[data-testid="production-preview"] iframe[title="Cue preview"]').first().locator('#audience-join-qr path')).toHaveAttribute('d', /^M/);
});

test('the Join QR Code is a cue with only its Join link to fill, and PREVIEW draws its code', async ({ page }) => {
  // The code alone (jc02): what the Join picker adds for an operator who wants nothing designed.
  // Added here the way that pick adds it (the picker itself needs a published link: the configured
  // walk presses it), it brings one cue whose only field is the link.
  await page.setViewportSize({ width: 1600, height: 900 });
  await bootstrapGraphic(page, { name: 'House Q&A' });
  const showId = await productionFor(page, 'Join Code Night');
  await page.evaluate(async (id) => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { buildDraftTemplate, initialDraft, mergeDraft } = await __noacgImport('/src/components/wizard/draft.ts');
    const { addGraphicToShow } = await __noacgImport('/src/model/shows.ts');
    const variant = variantById('jc02')!;
    const lines = variant.suggestedLines.map((l) => (l.title === 'Join link' ? { ...l, sample: 'https://noacg.studio/j/join-code-night' } : { ...l }));
    addGraphicToShow(id, buildDraftTemplate(variant, mergeDraft(initialDraft(), { variantId: variant.id, lines })), {});
    window.dispatchEvent(new Event('spx-data-changed'));
    await new Promise((r) => setTimeout(r));
  }, showId);
  const cue = page.locator('.pd-cue', { hasText: 'Join QR Code' }).first();
  await expect(cue).toBeVisible();
  await cue.click();
  const fields = page.getByTestId('cue-editor').locator('input[data-testid^="cue-field-"], textarea[data-testid^="cue-field-"]');
  await expect(fields).toHaveCount(1);
  await expect(page.getByTestId('cue-field-f0')).toHaveValue('https://noacg.studio/j/join-code-night');
  const card = page.frameLocator('[data-testid="production-preview"] iframe[title="Cue preview"]').first();
  await expect(card.locator('#audience-join-qr path')).toHaveAttribute('d', /^M/);
  expect(await card.locator('.audience').evaluate((el: HTMLElement) => el.innerText.trim()), 'no words on the card').toBe('');
});

test('the public join page answers honestly on an offline build', async ({ page }) => {
  // The page is a capability URL, so every "nothing here" answer is the SAME answer — but an
  // offline build is not a capability question at all, and saying so beats showing a form that
  // could never send anything.
  await page.goto('/join/friday-night-live');
  await expect(page.locator('#join')).toContainText('runs offline');
  // The short link is the same page (interaction spec D2).
  await page.goto('/j/friday-night-live');
  await expect(page.locator('#join')).toContainText('runs offline');
  await page.goto('/join/friday-night-live');
  await expect(page.locator('form, textarea')).toHaveCount(0);
  // …and it answers honestly IN THE PAGE'S OWN LOOK. The stylesheet ships with the join surface,
  // so every state that does not mount that surface — this one and the presenter view — used to
  // render as unstyled serif text flush against the left edge. An honest message nobody would
  // trust is not an honest answer.
  await expect(page.locator('#noacg-join-style')).toHaveCount(1);
  await expect(page.locator('#join')).toHaveClass(/\bnj\b/);
});

test('an unknown production workspace degrades to Playout rather than a dead surface', async ({ page }) => {
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  await productionFor(page, 'Degrade');
  const url = page.url();
  await page.goto(`${url.replace(/\/(data|audience)$/, '')}/nonsense`);
  await expect(page.getByTestId('production-verbs')).toBeVisible();
  await expect(page.getByTestId('production-audience')).toHaveCount(0);
});

test('results reach air only as cues the operator takes: one cue per question, nothing sent from Interaction (AC-9)', async ({ page }) => {
  // docs/work-specs/interaction/spec.md AC-9 and the Rules S1 to S16 in its phase 3 notes. Counts
  // become an ordinary cue's field values on the remembered result graphic; the renderer never
  // learns votes exist, and nothing in Interaction adds a row to the output's command log. Once the
  // operator has taken the cue, a running vote's counts follow on air by themselves (#3423).
  await bootstrapGraphic(page, { category: 'Polls', name: 'House Vote' });
  await productionFor(page, 'Derby Night');
  await page.getByTestId('action-log').locator('summary').click();
  const log = page.getByTestId('action-log-row');
  const sent = await log.count();
  let audience = await openWorkspace(page, 'audience');
  const stage = () => audience.getByTestId('audience-round-stage');
  const note = () => audience.getByTestId('audience-note');

  await addQuestion(audience, 'choice', 'Who wins the derby?', ['The home side', 'The visitors', 'A draw']);
  await goLive(audience, 'Who wins the derby?');
  await expect(audience.getByTestId('question-selected-text')).toHaveText('Who wins the derby?');
  await audience.getByTestId('audience-simulate-votes').click();
  await expect(audience.getByTestId('audience-tally-0')).toHaveText('2', { timeout: 10_000 });

  // The first press asks where results go (S5), then stages one cue there and remembers it.
  await stage().click();
  await audience.getByTestId('result-choose-graphic').filter({ hasText: 'House Vote' }).click();
  await expect(note()).toContainText('✓ Added a result cue on “House Vote”');
  await expect(stage()).toHaveText('Add results to rundown on House Vote');
  const staged = async () =>
    audience.evaluate(async () => {
      const { loadShows } = await __noacgImport('/src/model/shows.ts');
      const show = loadShows()[0];
      const results = (show.cues ?? []).filter((c) => c.label.startsWith('Vote —'));
      const cue = results[0];
      return cue ? { id: cue.id, count: results.length, values: cue.values, mapped: Object.values(show.resultCues ?? {}) } : null;
    });
  await expect.poll(async () => (await staged())?.values.f1).toBe('The home side | 2\nThe visitors | 1\nA draw | 1');
  const first = (await staged())!;
  expect(first.values.f0).toBe('Who wins the derby?');
  expect(first.values.f2).toBe('4 votes · voting open');
  expect(first.mapped).toEqual([first.id]);

  // A second press updates that cue (S2).
  await audience.getByTestId('audience-simulate-votes').click();
  await expect(audience.getByTestId('audience-tally-0')).toHaveText('4', { timeout: 10_000 });
  await stage().click();
  await expect(note()).toContainText('✓ Updated the result cue on “House Vote” with 8 votes');
  await expect.poll(async () => (await staged())?.values.f1).toBe('The home side | 4\nThe visitors | 2\nA draw | 2');
  expect((await staged())!.count).toBe(1);

  // Go live and both presses sent nothing (S8).
  await settleDurableWrites(audience);
  await expect(log).toHaveCount(sent);

  // Only the operator's Take puts the tally on air, and its rows are the Take's.
  await expect(page.getByTestId('live-cue-chip')).toContainText('nothing on air');
  await page.locator('.pd-cue', { hasText: 'Vote —' }).click();
  await page.getByTestId('verb-take').click();
  const program = page.frameLocator('[data-testid="program-stage"] iframe');
  await expect(program.locator('body')).toContainText('8 votes · voting open');
  await expect(log.first()).toContainText('Took “Vote — Who wins the derby?”');
  const taken = await log.count();
  expect(taken).toBeGreaterThan(sent);
  const chip = page.getByTestId('machine-state-chip');
  const onAir = await chip.textContent();

  // With the cue on air, the counts follow the vote on Program with no press (#3423), and the board
  // stays where it was: data never moves its state. The saved cue keeps what was staged.
  await audience.getByTestId('audience-simulate-votes').click();
  await expect(audience.getByTestId('audience-tally-0')).toHaveText('6', { timeout: 10_000 });
  await expect(program.locator('body')).toContainText('12 votes · voting open', { timeout: 10_000 });
  await expect(chip).toHaveText(onAir ?? '');
  expect((await staged())!.values.f2).toBe('8 votes · voting open');
  await expect.poll(() => log.count()).toBeGreaterThan(taken);
  await stage().click();
  await expect(note()).toContainText('its counts follow on air by themselves');
  await expect.poll(async () => (await staged())?.values.f2).toBe('12 votes · voting open');
  const followed = await log.count();

  // Stop writes "voting closed" into the cue (S7), sends nothing, and leaves the board where it was.
  await stopLive(audience, 'Who wins the derby?');
  await expect(note()).toContainText('now carries the final counts');
  await expect.poll(async () => (await staged())?.values.f2).toBe('12 votes · voting closed');
  await settleDurableWrites(audience);
  await expect(log).toHaveCount(followed);
  await expect(program.locator('body')).toContainText('12 votes · voting open');
  await expect(chip).toHaveText(onAir ?? '');
  await expect(chip).not.toHaveText(/result/i);

  // A question edit sends nothing either.
  await addQuestion(audience, 'open', 'Any message for the team?');
  await settleDurableWrites(audience);
  await expect(log).toHaveCount(followed);

  // A tab change (the Interaction tab closed and opened again) and a reload update the same cue:
  // the link is saved with the production, not held by the page (S1, S4).
  await settleDurableWrites(audience);
  await audience.close();
  audience = await openWorkspace(page, 'audience');
  await questionRow(audience, 'Who wins the derby?').getByTestId('question-row-text').click();
  await stage().click();
  await expect(note()).toContainText('✓ The result cue on “House Vote” now carries the final 12 votes');
  await settleDurableWrites(audience);
  await audience.reload();
  await questionRow(audience, 'Who wins the derby?').getByTestId('question-row-text').click();
  await stage().click();
  await expect(note()).toContainText('✓ The result cue on “House Vote” now carries the final 12 votes');
  expect(await staged()).toMatchObject({ id: first.id, count: 1 });
  expect((await staged())!.values.f2).toBe('12 votes · voting closed');
  await settleDurableWrites(audience);
  await expect(log).toHaveCount(followed);

  // The operator's Update moves the closed numbers on air.
  await page.getByTestId('verb-update').click();
  await expect(program.locator('body')).toContainText('12 votes · voting closed');
  await expect.poll(() => log.count()).toBeGreaterThan(followed);

  // A deleted result cue gets a new one, and the note says so (S3).
  await audience.evaluate(async (id) => {
    const { loadShows, removeShowCue } = await __noacgImport('/src/model/shows.ts');
    removeShowCue(loadShows()[0].id, id);
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    await commitDurableWrites();
  }, first.id);
  await audience.reload();
  await questionRow(audience, 'Who wins the derby?').getByTestId('question-row-text').click();
  await stage().click();
  await expect(note()).toContainText('The earlier result cue was deleted, so this is a new one.');
  const replaced = (await staged())!;
  expect(replaced.count).toBe(1);
  expect(replaced.id).not.toBe(first.id);
  expect(replaced.mapped).toContain(replaced.id);
});

test('a result cue is prepared before the question goes live, and its counts follow the vote on air with no press (#3423)', async ({ page }) => {
  await bootstrapGraphic(page, { category: 'Polls', name: 'House Vote' });
  await productionFor(page, 'Derby Night');
  await page.getByTestId('action-log').locator('summary').click();
  const log = page.getByTestId('action-log-row');
  const audience = await openWorkspace(page, 'audience');
  const program = page.frameLocator('[data-testid="program-stage"] iframe');
  const staged = async () =>
    audience.evaluate(async () => {
      const { loadShows } = await __noacgImport('/src/model/shows.ts');
      const show = loadShows()[0];
      const results = (show.cues ?? []).filter((c) => c.label.startsWith('Vote —'));
      return results.length ? { count: results.length, values: results[0].values } : null;
    });

  // Never live: the cue is added with the question's words and every option at 0, and does not say
  // voting is open before phones can vote.
  await addQuestion(audience, 'choice', 'Who scores first?', ['Home', 'Away', 'Nobody']);
  await expect(questionRow(audience, 'Who scores first?').getByTestId('question-live')).toHaveCount(0);
  await expect(audience.getByTestId('audience-round-stage')).toBeEnabled();
  await addResults(audience, 'House Vote');
  await expect(audience.getByTestId('audience-note')).toContainText('Its counts follow the vote once the question is live.');
  await expect.poll(async () => (await staged())?.values).toMatchObject({ f0: 'Who scores first?', f1: 'Home | 0\nAway | 0\nNobody | 0', f2: '0 votes' });

  // Taken before the stream, it airs at zero.
  await settleDurableWrites(audience);
  await page.locator('.pd-cue', { hasText: 'Vote — Who scores first?' }).click();
  await page.getByTestId('verb-take').click();
  await expect(program.locator('body')).toContainText('0 votes');
  await expect(program.locator('body')).not.toContainText('voting open');
  const chip = page.getByTestId('machine-state-chip');
  const onAir = await chip.textContent();
  const taken = await log.count();

  // Live and voting: the counts move in the cue and on air within a few seconds, with no press. The
  // board stays in its state, and the saved cue is not rewritten while the vote runs.
  await goLive(audience, 'Who scores first?');
  await audience.getByTestId('audience-simulate-votes').click();
  await expect(audience.getByTestId('audience-tally-0')).toHaveText('2', { timeout: 10_000 });
  await expect(program.locator('body')).toContainText('4 votes · voting open', { timeout: 10_000 });
  await expect(page.getByTestId('cue-candidate-f1').locator('textarea')).toHaveValue('Home | 2\nAway | 1\nNobody | 1');
  await expect(page.getByTestId('cue-candidate-f2').locator('input')).toHaveValue('4 votes · voting open');
  await expect(chip).toHaveText(onAir ?? '');
  await expect(chip).not.toHaveText(/result/i);
  // Each reading is an update on air, and they fold into one line of the action log, so the
  // operator's own presses stay readable (#3467).
  await expect(log).toHaveCount(taken + 1);
  await expect(log.first()).toHaveText(/Updated the vote counts/);
  await audience.getByTestId('audience-simulate-votes').click();
  await expect(program.locator('body')).toContainText('8 votes · voting open', { timeout: 10_000 });
  await expect(log.first()).toHaveText(/Updated the vote counts \d+ times/);
  await expect(log).toHaveCount(taken + 1);
  expect((await staged())!.values.f2).toBe('0 votes');

  // On Operate too, the vote's figures are named and only the question's own words are typed.
  const operate = await page.context().newPage();
  await operate.goto(page.url().replace('#/production/', '#/operate/'));
  await operate.getByTestId('dock-cue').filter({ hasText: 'Who scores first?' }).getByTestId('dock-cue-select').click();
  await expect(operate.getByTestId('operate-source-f1')).toBeVisible();
  await expect(operate.getByTestId('operate-source-f2')).toBeVisible();
  await expect(operate.getByTestId('operate-field-f0')).toBeVisible();

  // Closing leaves the final counts in the cue, as before, and only the board's presses move it.
  await stopLive(audience, 'Who scores first?');
  await expect(audience.getByTestId('audience-note')).toContainText('now carries the final counts');
  await expect.poll(async () => (await staged())?.values).toMatchObject({ f1: 'Home | 4\nAway | 2\nNobody | 2', f2: '8 votes · voting closed' });
  expect((await staged())!.count).toBe(1);
  await expect(page.getByTestId('cue-field-f2')).toHaveValue('8 votes · voting closed', { timeout: 10_000 });
  await expect(chip).toHaveText(onAir ?? '');
  await expect(operate.getByTestId('operate-field-f2')).toHaveValue('8 votes · voting closed', { timeout: 10_000 });
});

test('a rating is asked on one row of numbers, and its result airs with its average on a rating board that a vote is never offered (audience-question-types AC-1, AC-2)', async ({ page }) => {
  await bootstrapGraphic(page, { category: 'Polls', name: 'House Vote' });
  await productionFor(page, 'Quiz Night');
  const audience = await openWorkspace(page, 'audience');
  const program = page.frameLocator('[data-testid="program-stage"] iframe[title="Rating Lower"]');
  const staged = async () =>
    audience.evaluate(async () => {
      const { loadShows } = await __noacgImport('/src/model/shows.ts');
      const show = loadShows()[0];
      const cue = (show.cues ?? []).find((c) => c.label === 'Vote — How was the show?');
      const g = show.graphics.find((x) => x.id === cue?.sourceId);
      const title = (field: string) => (g?.template.fields ?? []).find((f) => f.field === field)?.title ?? field;
      return cue ? { graphic: g?.name, values: Object.fromEntries(Object.entries(cue.values).map(([k, v]) => [title(k), v])) } : null;
    });

  // A Multiple choice question is never offered a rating board (D6).
  await addQuestion(audience, 'choice', 'Who wins?', ['Home', 'Away']);
  await audience.getByTestId('audience-round-stage').click();
  const boards = audience.getByTestId('result-choose-board');
  await expect(boards.filter({ hasText: 'Result Columns Lower' })).toHaveCount(1);
  await expect(boards.filter({ hasText: /Rating (Lower|Full)/ })).toHaveCount(0);
  await audience.getByTestId('result-choose-cancel').click();

  // A rating of 1 to 5 with its end words: the composer's phone shows one row of five numbers.
  await addRating(audience, 'How was the show?', 5, 'Poor', 'Great');
  await expect(questionRow(audience, 'How was the show?')).toContainText('Rating');
  await expect(audience.getByTestId('audience-tally')).toContainText('5 · Great');

  // Before Go live: the rating board is offered first, and the cue holds the scale at 0 and no average.
  await audience.getByTestId('audience-round-stage').click();
  await expect(boards.first()).toContainText('Rating Lower');
  await expect(boards.nth(1)).toContainText('Rating Full');
  await boards.filter({ hasText: 'Rating Lower' }).click();
  await expect(audience.getByTestId('audience-note')).toContainText(/✓.*result cue/);
  await expect.poll(async () => (await staged())?.values).toMatchObject({
    Question: 'How was the show?',
    Options: '1 · Poor | 0\n2 | 0\n3 | 0\n4 | 0\n5 · Great | 0',
    'Vote count': '0 votes',
    Average: '',
  });
  expect((await staged())?.graphic).toBe('Rating Lower');

  // Taken before the stream, then live: the viewer preview is the phone, one row of numbers with
  // the end words, and the counts and the average follow on air with no press.
  await settleDurableWrites(audience);
  await page.locator('.pd-cue', { hasText: 'Vote — How was the show?' }).click();
  await page.getByTestId('verb-take').click();
  await expect(program.locator('body')).toContainText('0 votes');
  // The rating board walks the vote's machine: the operator's Close voting, Show result and Call
  // the winner are there for its cue (types/ratingBoard.ts).
  await expect(page.getByTestId('cue-action-close')).toBeEnabled();
  await expect(page.getByTestId('cue-action-result')).toBeVisible();
  await expect(page.getByTestId('cue-action-call')).toBeVisible();
  await goLive(audience, 'How was the show?');
  await audience.getByTestId('audience-preview-details').locator('summary').click();
  const phone = audience.getByTestId('audience-preview').getByTestId('nj-scale');
  await expect(phone.locator('.nj-opt')).toHaveText(['1', '2', '3', '4', '5']);
  await expect(audience.getByTestId('audience-preview').locator('.nj-scale-ends')).toHaveText('PoorGreat');
  // Simulated phones: two on 1, one on each of 2 to 5, so the average is 16 / 6.
  await audience.getByTestId('audience-simulate-votes').click();
  await expect(audience.getByTestId('audience-tally-0')).toHaveText('2', { timeout: 10_000 });
  await expect(program.locator('body')).toContainText('6 votes · voting open', { timeout: 10_000 });
  await expect(program.locator('#f5')).toHaveText('2.7');
  await expect(page.getByTestId('cue-candidate-f5').locator('input')).toHaveValue('2.7');

  // Stop leaves the final counts and the average in the one cue.
  await stopLive(audience, 'How was the show?');
  await expect.poll(async () => (await staged())?.values).toMatchObject({
    Options: '1 · Poor | 2\n2 | 1\n3 | 1\n4 | 1\n5 · Great | 1',
    'Vote count': '6 votes · voting closed',
    Average: '2.7',
  });
});

test('a quiz keeps its answer off phones and cues until Reveal, then marks it on a quiz board by Update (audience-question-types AC-3, AC-4)', async ({ page }) => {
  await bootstrapGraphic(page, { category: 'Polls', name: 'House Vote' });
  await productionFor(page, 'Quiz Night');
  const audience = await openWorkspace(page, 'audience');
  const program = page.frameLocator('[data-testid="program-stage"] iframe[title="Quiz Lower"]');
  const staged = async () =>
    audience.evaluate(async () => {
      const { loadShows } = await __noacgImport('/src/model/shows.ts');
      const show = loadShows()[0];
      const cue = (show.cues ?? []).find((c) => c.label === 'Vote — Largest planet?');
      const g = show.graphics.find((x) => x.id === cue?.sourceId);
      const title = (field: string) => (g?.template.fields ?? []).find((f) => f.field === field)?.title ?? field;
      return cue ? { graphic: g?.name, values: Object.fromEntries(Object.entries(cue.values).map(([k, v]) => [title(k), v])) } : null;
    });
  /** Everything a phone can read: the rehearsal room's rounds as stored and the join view it is
   *  handed, as the server's join resolve hands it over. Neither may say which option is right. */
  const phoneSees = async () =>
    audience.evaluate(async () => {
      const { loadShows } = await __noacgImport('/src/model/shows.ts');
      const { localAudienceFor, LOCAL_ROOM_KEY } = await __noacgImport('/src/audience/localAudience.ts');
      const show = loadShows()[0];
      const view = await localAudienceFor(show.id, show.name).joinView('phone-1');
      return { view: JSON.stringify(view), room: localStorage.getItem(LOCAL_ROOM_KEY) ?? '' };
    });
  const noAnswer = (text: string) => {
    expect(text).not.toMatch(/"correct(?:Option|_option)?"\s*:\s*\d/);
    expect(text).not.toMatch(/revealed/);
  };

  // A Quiz: Multiple choice with one option marked correct. The composer's phone never shows it.
  await audience.getByTestId('question-add').click();
  await audience.getByTestId('question-type-quiz').click();
  await audience.getByTestId('question-text').fill('Largest planet?');
  await fillOptions(audience, ['Mars', 'Jupiter', 'Saturn']);
  await expect(audience.getByTestId('question-save')).toBeDisabled();
  await audience.getByTestId('question-correct').selectOption('1');
  await expect(audience.getByTestId('question-preview').locator('.nj-opt')).toHaveCount(3);
  await expect(audience.getByTestId('question-preview')).not.toContainText('✓');
  await audience.getByTestId('question-save').click();
  await expect(questionRow(audience, 'Largest planet?')).toContainText('Quiz');
  // The operator's own tally marks it; nothing else does.
  await expect(audience.getByTestId('audience-tally').locator('li').nth(1).getByTestId('audience-tally-correct')).toBeVisible();

  // Before Go live: the quiz boards are offered first, and the cue holds the options at 0, no answer.
  await audience.getByTestId('audience-round-stage').click();
  const boards = audience.getByTestId('result-choose-board');
  await expect(boards.first()).toContainText('Quiz Lower');
  await expect(boards.nth(1)).toContainText('Quiz Full');
  await boards.filter({ hasText: 'Quiz Lower' }).click();
  await expect(audience.getByTestId('audience-note')).toContainText(/✓.*result cue/);
  await expect.poll(async () => (await staged())?.values).toMatchObject({ Options: 'Mars | 0\nJupiter | 0\nSaturn | 0', 'Correct answer': '', Correct: '' });
  expect((await staged())?.graphic).toBe('Quiz Lower');

  // On air, then live: the phone gets three options and its own choice only.
  await settleDurableWrites(audience);
  await page.locator('.pd-cue', { hasText: 'Vote — Largest planet?' }).click();
  await page.getByTestId('verb-take').click();
  await expect(program.locator('body')).toContainText('0 votes');
  await goLive(audience, 'Largest planet?');
  await expect(audience.getByTestId('audience-quiz-reveal')).toHaveCount(0);
  await audience.getByTestId('audience-preview-details').locator('summary').click();
  await expect(audience.getByTestId('audience-preview').locator('.nj-opt')).toHaveText(['AMars', 'BJupiter', 'CSaturn']);
  const live = await phoneSees();
  expect(live.view).toContain('Jupiter');
  noAnswer(live.view);
  noAnswer(live.room);
  // Simulated phones: two on Mars, one on Jupiter, one on Saturn.
  await audience.getByTestId('audience-simulate-votes').click();
  await expect(program.locator('body')).toContainText('4 votes · voting open', { timeout: 10_000 });

  // Stopped, still no answer anywhere; the cue carries the final counts.
  await stopLive(audience, 'Largest planet?');
  await expect.poll(async () => (await staged())?.values).toMatchObject({ Options: 'Mars | 2\nJupiter | 1\nSaturn | 1', 'Correct answer': '', Correct: '' });
  const closed = await phoneSees();
  noAnswer(closed.view);
  noAnswer(closed.room);

  // Reveal writes the answer into the cue, and only there: air shows it on the operator's Update.
  await audience.getByTestId('audience-quiz-reveal').click();
  await expect(audience.getByTestId('audience-note')).toContainText('and the answer');
  await expect(audience.getByTestId('audience-quiz-reveal')).toHaveText('Answer revealed');
  await expect.poll(async () => (await staged())?.values).toMatchObject({ 'Correct answer': 'B', Correct: '25% right' });
  noAnswer((await phoneSees()).room);
  await expect(program.locator('.poll-row-correct')).toHaveCount(0);
  await expect(program.locator('#f6')).toHaveText('');
  // Continue alone carries the answer to the board already on air, with its result step.
  await settleDurableWrites(audience);
  await page.locator('.pd-cue', { hasText: 'Vote — Largest planet?' }).click();
  await page.getByTestId('verb-next').click();
  await expect(program.locator('.poll-row-correct')).toContainText('Jupiter');
  await expect(program.locator('.poll-row-dim')).toHaveCount(2);
  await expect(program.locator('#f6')).toHaveText('25% right');

  // Asked again as a new count: the reveal and the answer on the cue are taken back first.
  await questionRow(audience, 'Largest planet?').getByTestId('question-go-live').click();
  await audience.getByTestId('question-run-new').click();
  await expect(questionRow(audience, 'Largest planet?').getByTestId('question-live')).toBeVisible();
  await expect.poll(async () => (await staged())?.values).toMatchObject({ 'Correct answer': '', Correct: '' });
});

test('quiz points add up on a leaderboard of approved nicknames only, through Update (audience-question-types AC-8)', async ({ page }) => {
  await bootstrapGraphic(page, { category: 'Polls', name: 'House Vote' });
  await productionFor(page, 'Quiz Night');
  // `let`: the journey closes Interaction and opens it again.
  let audience = await openWorkspace(page, 'audience');
  const program = page.frameLocator('[data-testid="program-stage"] iframe[title="Leaderboard Lower"]');
  /** The leaderboard cue's rows as staged: Name N and Points N by title. */
  const board = async () =>
    audience.evaluate(async () => {
      const { loadShows } = await __noacgImport('/src/model/shows.ts');
      const show = loadShows()[0];
      const cue = (show.cues ?? []).find((c) => c.label === 'Quiz leaderboard');
      const g = show.graphics.find((x) => x.id === cue?.sourceId);
      const title = (field: string) => (g?.template.fields ?? []).find((f) => f.field === field)?.title ?? field;
      if (!cue) return null;
      const values = Object.fromEntries(Object.entries(cue.values).map(([k, v]) => [title(k), v]));
      const rows: string[] = [];
      for (let n = 1; `Name ${n}` in values; n++) if (values[`Name ${n}`]) rows.push(`${values[`Name ${n}`]} ${values[`Points ${n}`]}`);
      return { graphic: g?.name, rows, all: JSON.stringify(cue.values) };
    });
  /** Two phones (and one with no nickname) act through the rehearsal room, as the join page does. */
  const phones = async (act: { nickname?: [string, string][]; vote?: [string, number][] }) =>
    audience.evaluate(async (act) => {
      const { loadShows } = await __noacgImport('/src/model/shows.ts');
      const { localAudienceFor, LOCAL_ROOM_KEY } = await __noacgImport('/src/audience/localAudience.ts');
      const show = loadShows()[0];
      const room = localAudienceFor(show.id, show.name);
      const said: boolean[] = [];
      for (const [device, name] of act.nickname ?? []) said.push((await room.nickname(device, name)).ok);
      const round = (await room.joinView('phone-x')).state.round;
      for (const [device, option] of act.vote ?? []) said.push(round ? (await room.vote(device, round.id, option, round.revision)).ok : false);
      // A rehearsal phone is another tab: its change reaches the workspace as a storage event.
      window.dispatchEvent(new StorageEvent('storage', { key: LOCAL_ROOM_KEY }));
      return said;
    }, act);
  const addQuiz = async (text: string, options: string[], correct: number) => {
    await audience.getByTestId('question-add').click();
    await audience.getByTestId('question-type-quiz').click();
    await audience.getByTestId('question-text').fill(text);
    await fillOptions(audience, options);
    await audience.getByTestId('question-correct').selectOption(String(correct));
    await audience.getByTestId('question-save').click();
    await expect(questionRow(audience, text)).toContainText('Quiz');
  };

  // A quiz goes live: from then on phones may give a nickname, and the phone page offers it.
  await addQuiz('Largest planet?', ['Mars', 'Jupiter', 'Saturn'], 1);
  await goLive(audience, 'Largest planet?');
  await audience.getByTestId('audience-preview-details').locator('summary').click();
  await expect(audience.getByTestId('audience-preview').getByTestId('nj-nickname')).toBeVisible();
  expect(await phones({ nickname: [['phone-ana', 'Ana'], ['phone-ben', 'Ben']], vote: [['phone-ana', 1], ['phone-ben', 1], ['phone-cy', 0]] })).toEqual([true, true, true, true, true]);

  // The leaderboard is staged before any reveal: a cue with no rows.
  await audience.getByTestId('audience-leaderboard-stage').click();
  await audience.getByTestId('leaderboard-choose-board').filter({ hasText: 'Leaderboard Lower' }).click();
  await expect(audience.getByTestId('audience-note')).toContainText('has no rows yet');
  await expect.poll(async () => (await board())?.rows).toEqual([]);
  expect((await board())?.graphic).toBe('Leaderboard Lower');
  await settleDurableWrites(audience);
  await page.locator('.pd-cue', { hasText: 'Quiz leaderboard' }).click();
  await page.getByTestId('verb-take').click();
  await expect(program.locator('body')).not.toContainText('Ana');

  // Revealed, but nobody approved: still no rows. Two right phones, neither named on air.
  await stopLive(audience, 'Largest planet?');
  await audience.getByTestId('audience-quiz-reveal').click();
  await expect(audience.getByTestId('audience-quiz-reveal')).toHaveText('Answer revealed');
  await expect.poll(async () => (await board())?.rows).toEqual([]);

  // Ana approved in Messages: the cue follows by itself; air only on Update. Ben is never approved.
  await audience.getByTestId('message-question-filter').selectOption('nicknames');
  const ana = audience.locator('[data-testid^="audience-row-"]', { hasText: 'Ana' });
  await expect(audience.locator('[data-testid^="audience-row-"]')).toHaveCount(2);
  await expect(ana.getByTestId('audience-prepare')).toHaveCount(0);
  await ana.getByTestId('audience-approve-nickname').click();
  await expect.poll(async () => (await board())?.rows).toEqual(['Ana 1']);
  await expect(program.locator('body')).not.toContainText('Ana');
  await settleDurableWrites(audience);
  await page.locator('.pd-cue', { hasText: 'Quiz leaderboard' }).click();
  await page.getByTestId('verb-update').click();
  await expect(program.locator('body')).toContainText('Ana');

  // A second quiz, revealed: Ana adds a point; a reveal is counted once however often the board is
  // rewritten (an anonymise and its undo rewrite it twice more).
  await addQuiz('Smallest planet?', ['Mercury', 'Mars'], 0);
  await goLive(audience, 'Smallest planet?');
  expect(await phones({ vote: [['phone-ana', 0], ['phone-ben', 0], ['phone-cy', 1]] })).toEqual([true, true, true]);
  await stopLive(audience, 'Smallest planet?');
  await audience.getByTestId('audience-quiz-reveal').click();
  await expect.poll(async () => (await board())?.rows).toEqual(['Ana 2']);
  // Approved, it has left the inbox: the operator finds it under All.
  await audience.getByTestId('audience-filter-all').click();
  // The box follows the saved row, so it is clicked and then read back.
  await ana.getByTestId('audience-anonymize').click();
  await expect(ana.getByTestId('audience-anonymize')).toBeChecked();
  await expect.poll(async () => (await board())?.rows).toEqual([]);
  await ana.getByTestId('audience-anonymize').click();
  await expect(ana.getByTestId('audience-anonymize')).not.toBeChecked();
  await expect.poll(async () => (await board())?.rows).toEqual(['Ana 2']);

  // Ben, right twice and never approved, is on no cue and not on air.
  expect((await board())?.all).not.toContain('Ben');
  await settleDurableWrites(audience);
  await page.locator('.pd-cue', { hasText: 'Quiz leaderboard' }).click();
  await page.getByTestId('verb-update').click();
  await expect(program.locator('body')).toContainText('2');
  await expect(program.locator('body')).not.toContainText('Ben');

  // Ana renames herself while Interaction is closed: her newest nickname waits for approval, so she
  // is unnamed, and the cue follows as soon as Interaction reads Messages again.
  await settleDurableWrites(audience);
  await audience.close();
  expect(await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const { localAudienceFor } = await __noacgImport('/src/audience/localAudience.ts');
    const show = loadShows()[0];
    return (await localAudienceFor(show.id, show.name).nickname('phone-ana', 'Ana Two')).ok;
  })).toBe(true);
  audience = await openWorkspace(page, 'audience');
  await expect.poll(async () => (await board())?.rows).toEqual([]);
});

test('a catalog quiz board takes a quiz by the same press, and its Continue calls no answer before Reveal (audience-question-types AC-4)', async ({ page }) => {
  await bootstrapGraphic(page, { category: 'Polls', name: 'House Vote' });
  await productionFor(page, 'Quiz Night');
  const audience = await openWorkspace(page, 'audience');
  const program = page.frameLocator('[data-testid="program-stage"] iframe[title="Sport Triple"]');
  await audience.getByTestId('question-add').click();
  await audience.getByTestId('question-type-quiz').click();
  await audience.getByTestId('question-text').fill('Largest planet?');
  await fillOptions(audience, ['Venus', 'Mars', 'Jupiter', 'Saturn']);
  await audience.getByTestId('question-correct').selectOption('2');
  // The answer follows its words: the row removed above it does not move it.
  await audience.getByTestId('question-option-row').first().getByTestId('question-option-remove').click();
  await expect(audience.getByTestId('question-correct').locator('option:checked')).toHaveText('B Jupiter');
  await audience.getByTestId('question-save').click();
  await goLive(audience, 'Largest planet?');
  await audience.getByTestId('audience-simulate-votes').click();
  await expect(audience.getByTestId('audience-tally-0')).toHaveText('2', { timeout: 10_000 });
  await stopLive(audience, 'Largest planet?');

  // Three options: the three-answer boards are offered, and a four-answer one is not.
  await audience.getByTestId('audience-round-stage').click();
  const boards = audience.getByTestId('result-choose-board');
  await expect(boards.filter({ hasText: 'Sport Triple' })).toHaveCount(1);
  await expect(boards.filter({ hasText: 'Arena Quiz' })).toHaveCount(0);
  await boards.filter({ hasText: 'Sport Triple' }).click();
  await expect(audience.getByTestId('audience-note')).toContainText(/✓.*result cue/);

  // Taken and continued to its reveal step before the operator's Reveal: no row is called correct.
  await settleDurableWrites(audience);
  await page.locator('.pd-cue', { hasText: 'Vote — Largest planet?' }).click();
  await page.getByTestId('verb-take').click();
  await expect(program.locator('body')).toContainText('Jupiter');
  await page.getByTestId('verb-next').click();
  await page.waitForTimeout(800);
  await expect(program.locator('.quiz-correct')).toHaveCount(0);

  // Revealed, then sent with Update to the board already on its reveal step: Jupiter is the answer.
  await audience.getByTestId('audience-quiz-reveal').click();
  await expect(audience.getByTestId('audience-note')).toContainText('and the answer');
  await expect(program.locator('.quiz-correct')).toHaveCount(0);
  await settleDurableWrites(audience);
  await page.locator('.pd-cue', { hasText: 'Vote — Largest planet?' }).click();
  await page.getByTestId('verb-update').click();
  await expect(program.locator('.quiz-correct')).toContainText('Jupiter');

  // Its results cleared, the answer leaves the cue, and Update takes the old verdict off air.
  const quizRow = questionRow(audience, 'Largest planet?');
  await quizRow.getByTestId('question-more').click();
  await audience.getByTestId('question-clear').click();
  await audience.getByTestId('question-clear').click();
  await expect(audience.getByTestId('audience-note')).toContainText('Cleared');
  await settleDurableWrites(audience);
  await page.locator('.pd-cue', { hasText: 'Vote — Largest planet?' }).click();
  await page.getByTestId('verb-update').click();
  await expect(program.locator('.quiz-correct')).toHaveCount(0);
  await expect(program.locator('.quiz-dim')).toHaveCount(0);
});

test("a graphic set to Finnish on its control page stages its result line in Finnish (#3489)", async ({ page }) => {
  // The graphic's Language choice writes its document's <html lang> and nothing else, and the
  // staged count line reads that (control/voteCountWords.ts). Left alone, a graphic says English.
  await bootstrapGraphic(page, { category: 'Polls', name: 'House Vote' });
  const library = (id: string) =>
    page.evaluate(async (gid) => (await __noacgImport('/src/model/library.ts')).graphicById(gid)?.template.html ?? '', id);
  const id = await page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const { doc, error } = createGraphic(useTemplateStore.getState().template, { name: 'House Vote' });
    if (error) throw new Error(error);
    return doc.id as string;
  });
  await settleDurableWrites(page);
  const before = await library(id);
  expect(before).toContain('<html lang="en">');
  await page.goto(`/app#/control/${id}`);
  const language = page.getByTestId('control-language');
  await expect(language).toHaveValue('en');
  await language.selectOption({ label: 'Suomi' });
  await expect(language).toHaveValue('fi');
  await settleDurableWrites(page);
  expect(await library(id)).toBe(before.replace('<html lang="en">', '<html lang="fi">'));

  await page.evaluate(async (gid) => {
    const { createShowNamedChecked, addGraphicToShow } = await __noacgImport('/src/model/shows.ts');
    const { graphicById } = await __noacgImport('/src/model/library.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const { useRouter } = await __noacgImport('/src/app/router.ts');
    const { show } = createShowNamedChecked('Derby Night');
    const { error } = addGraphicToShow(show.id, graphicById(gid)!.template, { graphicId: gid });
    const failure = error ?? (await commitDurableWrites());
    if (failure) throw new Error(failure);
    useRouter.getState().navigate({ view: 'production', id: show.id });
    await new Promise((resolve) => setTimeout(resolve));
  }, id);
  await expect(page.getByTestId('production-page')).toBeVisible();
  const audience = await openWorkspace(page, 'audience');
  await addQuestion(audience, 'choice', 'Kuka voittaa?', ['Koti', 'Vieras', 'Tasapeli']);
  await goLive(audience, 'Kuka voittaa?');
  await audience.getByTestId('audience-simulate-votes').click();
  await expect(audience.getByTestId('audience-tally-0')).toHaveText('2', { timeout: 10_000 });
  await audience.getByTestId('audience-round-stage').click();
  await audience.getByTestId('result-choose-graphic').filter({ hasText: 'House Vote' }).click();
  await expect
    .poll(async () =>
      audience.evaluate(async () => {
        const { loadShows } = await __noacgImport('/src/model/shows.ts');
        return (loadShows()[0].cues ?? []).find((c) => c.label.startsWith('Vote —'))?.values.f2;
      }),
    )
    .toBe('4 ääntä · äänestys auki');
});

test('a question and its join link go on one cue: a vote board with a QR layer, a Join card with a Question layer; a renamed link moves both (#3422)', async ({ page }) => {
  await bootstrapGraphic(page, { category: 'Polls', name: 'House Vote' });
  const showId = await productionFor(page, 'Cup Night');
  // Two imported designs, built by the studio's own import: a vote board with a QR layer, and a
  // card with only a Question text layer beside its QR layer. The production is published (its
  // join name is stored), so it has a link.
  const made = await page.evaluate(async (id) => {
    const { importSvgMarkup } = await __noacgImport('/src/assets/svgImport.ts');
    const { IMPORTED_SVG } = await __noacgImport('/src/templates/importedDesign/svg.ts');
    const { initialDraft, mergeDraft, draftToOptions } = await __noacgImport('/src/components/wizard/draft/core.ts');
    const D = await __noacgImport('/src/components/wizard/import/draft.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const build = (name: string, markup: string) => {
      const patch = D.svgDraftFromImport(importSvgMarkup(markup), { resolution: { width: 1920, height: 1080 }, previous: { name: '', designSvg: null } });
      return { ...IMPORTED_SVG.create(draftToOptions(IMPORTED_SVG, mergeDraft(initialDraft(), patch))), name };
    };
    const rows = [1, 2, 3, 4]
      .map((n) => `<text id="Option ${n}" x="60" y="${170 + n * 90}" font-family="Arial" font-size="32" fill="#fff">Option ${n}</text><rect id="Bar ${n}" x="360" y="${140 + n * 90}" width="600" height="40" fill="#f2a900"/>`)
      .join('');
    const qr = '<rect id="QR" x="1020" y="400" width="240" height="240" fill="#888"/>';
    const vote = build('Vote with code', `<svg xmlns="http://www.w3.org/2000/svg" width="1300" height="700" viewBox="0 0 1300 700"><rect id="Plate" width="1300" height="700" fill="#101820"/><text id="Question" x="60" y="120" font-family="Arial" font-size="48" fill="#fff">Which way?</text>${rows}<text id="Vote count" x="60" y="660" font-family="Arial" font-size="28" fill="#ccc">0 votes</text>${qr}</svg>`);
    const asks = build('Question with code', `<svg xmlns="http://www.w3.org/2000/svg" width="1300" height="700" viewBox="0 0 1300 700"><rect id="Plate" width="1300" height="700" fill="#101820"/><text id="Question" x="60" y="120" font-family="Arial" font-size="48" fill="#fff">Ask here</text>${qr}</svg>`);
    for (const t of [vote, asks]) {
      const added = shows.addGraphicToShow(id, t);
      if (added.error) throw new Error(added.error);
    }
    shows.setShowAudienceSlugs(id, { joinSlug: 'cup-night' });
    return { vote: vote.fields.map((f: { title?: string }) => f.title), asks: asks.fields.map((f: { title?: string }) => f.title) };
  }, showId);
  expect(made.vote).toEqual(expect.arrayContaining(['Question', 'Options', 'Join link']));
  expect(made.asks).toEqual(expect.arrayContaining(['Question', 'Join link']));
  expect(made.asks).not.toContain('Options');
  await settleDurableWrites(page);

  const audience = await openWorkspace(page, 'audience');
  const link = (name: string) => audience.evaluate(async (n) => (await __noacgImport('/src/control/hostedControl.ts')).joinPageUrl(n), name);
  const cuesOn = (graphic: string) =>
    audience.evaluate(async ({ id, graphic }) => {
      const { loadShows } = await __noacgImport('/src/model/shows.ts');
      const show = loadShows().find((s) => s.id === id)!;
      const g = show.graphics.find((x) => x.name === graphic)!;
      const title = (field: string) => (g.template.fields ?? []).find((f) => f.field === field)?.title ?? field;
      return (show.cues ?? [])
        .filter((c) => c.sourceId === g.id)
        .map((c) => ({ label: c.label, values: Object.fromEntries(Object.entries(c.values).filter(([, v]) => v !== '').map(([k, v]) => [title(k), v])) }));
    }, { id: showId, graphic });

  // FROM THE QUESTION: Add results to rundown on the vote board with a QR layer makes one cue with
  // the question and its options, before the question goes live. This build offers no link (no
  // backend), so the press leaves the Join link alone, as Add Join card does.
  await addQuestion(audience, 'choice', 'Who lifts the cup?', ['North', 'South']);
  await addResults(audience, 'Vote with code');
  const resultCue = async () => (await cuesOn('Vote with code')).filter((c) => c.label.startsWith('Vote —')).map((c) => c.values);
  await expect.poll(resultCue).toEqual([expect.objectContaining({ Question: 'Who lifts the cup?', Options: 'North | 0\nSouth | 0' })]);
  expect((await resultCue())[0]['Join link'], 'no link where the page offers none').toBeUndefined();
  // Published, the press hands the write the link for the join name as stored: the same cue then
  // carries the question, its options and the link.
  const cupLink = await link('cup-night');
  await settleDurableWrites(audience);
  await audience.evaluate(async (id) => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const { joinPageUrl } = await __noacgImport('/src/control/hostedControl.ts');
    const { pollFieldMap } = await __noacgImport('/src/control/resultStaging.ts');
    const show = shows.loadShows().find((s) => s.id === id)!;
    const questionId = Object.keys(show.resultCues ?? {})[0];
    const staged = shows.stageShowResult(id, questionId, { valuesFor: (fields) => (pollFieldMap(fields) ? {} : null), label: 'unused', joinLink: joinPageUrl });
    if (staged.error) throw new Error(staged.error);
    await new Promise((r) => setTimeout(r));
  }, showId);
  await expect.poll(resultCue).toEqual([expect.objectContaining({ Question: 'Who lifts the cup?', Options: 'North | 0\nSouth | 0', 'Join link': cupLink })]);

  // A Join card with a Question layer takes the question selected on this page with the link
  // (what Add Join card to rundown writes; the button itself needs the published service).
  await settleDurableWrites(audience);
  await audience.evaluate(async ({ id, link }) => {
    const { stageShowJoin } = await __noacgImport('/src/model/shows.ts');
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const card = loadShows().find((s) => s.id === id)!.graphics.find((g) => g.name === 'Question with code')!;
    const staged = stageShowJoin(id, link, { chosen: card.id, question: 'Who lifts the cup?' });
    if (staged.error) throw new Error(staged.error);
    await new Promise((r) => setTimeout(r));
  }, { id: showId, link: cupLink });
  await expect.poll(async () => (await cuesOn('Question with code')).filter((c) => c.label === 'Join card').map((c) => c.values)).toEqual([
    expect.objectContaining({ Question: 'Who lifts the cup?', 'Join link': cupLink }),
  ]);

  // A RENAMED LINK moves both cues, and nothing else in them.
  await settleDurableWrites(audience);
  const renamed = await link('cup-final');
  const moved = await audience.evaluate(async ({ id, to }) => {
    const shows = await __noacgImport('/src/model/shows.ts');
    shows.setShowAudienceSlugs(id, { joinSlug: 'cup-final' });
    const staged = shows.relinkShowJoinCues(id, ['cup-night'], 'cup-final', to);
    await new Promise((r) => setTimeout(r));
    return staged.outcome();
  }, { id: showId, to: renamed });
  expect(moved).toBeGreaterThanOrEqual(2);
  await expect
    .poll(async () => [...(await cuesOn('Vote with code')), ...(await cuesOn('Question with code'))].filter((c) => c.label.startsWith('Vote —') || c.label === 'Join card').map((c) => c.values))
    .toEqual([
      expect.objectContaining({ Question: 'Who lifts the cup?', Options: 'North | 0\nSouth | 0', 'Join link': renamed }),
      expect.objectContaining({ Question: 'Who lifts the cup?', 'Join link': renamed }),
    ]);
});

test('Add results marks the question card that shows no scores before the operator picks; the vote board is not marked (#3426)', async ({ page }) => {
  await bootstrapGraphic(page, { category: 'Polls', name: 'House Vote' });
  const showId = await productionFor(page, 'Quiz Night');
  // The issue's two graphics, the card built by the studio's own import: a Question layer, Option
  // layers and a QR layer, and nothing that draws a count.
  const titles = await page.evaluate(async (showId) => {
    const { importSvgMarkup } = await __noacgImport('/src/assets/svgImport.ts');
    const { IMPORTED_SVG } = await __noacgImport('/src/templates/importedDesign/svg.ts');
    const { initialDraft, mergeDraft, draftToOptions } = await __noacgImport('/src/components/wizard/draft/core.ts');
    const D = await __noacgImport('/src/components/wizard/import/draft.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const options = [1, 2, 3].map((n) => `<text id="Option ${n}" x="60" y="${170 + n * 90}" font-family="Arial" font-size="32" fill="#fff">Option ${n}</text>`).join('');
    const markup = `<svg xmlns="http://www.w3.org/2000/svg" width="1300" height="700" viewBox="0 0 1300 700"><rect id="Plate" width="1300" height="700" fill="#101820"/><text id="Question" x="60" y="120" font-family="Arial" font-size="48" fill="#fff">Which way?</text>${options}<rect id="QR" x="1020" y="400" width="240" height="240" fill="#888"/></svg>`;
    const svg = importSvgMarkup(markup);
    const patch = D.svgDraftFromImport(svg, { resolution: { width: 1920, height: 1080 }, previous: { name: '', designSvg: null } });
    // With no bar drawn the step proposes no vote; the author picks Live vote and binds the
    // Question and Option layers, the only ones there are.
    const id = (label: string) => svg.candidates.find((c: { label: string }) => c.label === label)!.id;
    patch.svgBehaviour = { kind: 'poll', question: id('Question'), rows: [1, 2, 3].map((n) => ({ ...D.emptyPollRow(), label: id(`Option ${n}`) })), total: '', badge: '' };
    const card = { ...IMPORTED_SVG.create(draftToOptions(IMPORTED_SVG, mergeDraft(initialDraft(), patch))), name: 'Question card' };
    const added = shows.addGraphicToShow(showId, card);
    if (added.error) throw new Error(added.error);
    return card.fields.map((f: { title?: string }) => f.title);
  }, showId);
  expect(titles, 'the card takes the vote fields by title').toEqual(expect.arrayContaining(['Question', 'Options', 'Join link']));
  await settleDurableWrites(page);

  const audience = await openWorkspace(page, 'audience');
  await addQuestion(audience, 'choice', 'Which way?', ['Left', 'Right']);
  await audience.getByTestId('audience-round-stage').click();
  const here = audience.getByTestId('result-choose-graphic');
  const card = here.filter({ hasText: 'Question card' });
  const board = here.filter({ hasText: 'House Vote' });
  await expect(card.getByTestId('result-no-scores')).toHaveText('No scores');
  await expect(card).toHaveAccessibleName('Results on Question card, in this production, shows no scores');
  await expect(board).toBeVisible();
  await expect(board.getByTestId('result-no-scores')).toHaveCount(0);
  await expect(audience.getByTestId('result-choose-board').getByTestId('result-no-scores')).toHaveCount(0);
  // Still a destination: it shows the question and its options (and, since #3422, the link).
  await card.click();
  await expect(audience.getByTestId('audience-note').filter({ hasText: /✓.*result cue on “Question card”/ })).toBeVisible();
  // Remembered, the next press goes straight there: the button carries the same mark.
  await addQuestion(audience, 'choice', 'Which side?', ['Up', 'Down']);
  await expect(audience.getByTestId('audience-round-stage')).toContainText('on Question card');
  await expect(audience.getByTestId('audience-round-stage').getByTestId('result-no-scores')).toHaveText('No scores');
});

test('a second operator tab updates the same result cue; a graphic without the fields gets a new cue (AC-9)', async ({ page }) => {
  // Two Interaction tabs of one production stand for two operators of one browser; a synced
  // second operator reads the same saved link (Node: scripts/result-staging.test.mjs).
  await bootstrapGraphic(page, { category: 'Polls', name: 'House Vote' });
  await productionFor(page, 'Two Desks');
  const one = await openWorkspace(page, 'audience');
  await addQuestion(one, 'choice', 'Best goal?', ['First', 'Second']);
  await goLive(one, 'Best goal?');
  await one.getByTestId('audience-round-stage').click();
  await one.getByTestId('result-choose-graphic').filter({ hasText: 'House Vote' }).click();
  await expect(one.getByTestId('audience-note')).toContainText('✓ Added a result cue');
  await settleDurableWrites(one);
  const two = await openWorkspace(page, 'audience');
  await questionRow(two, 'Best goal?').getByTestId('question-row-text').click();
  await two.getByTestId('audience-round-stage').click();
  await expect(two.getByTestId('audience-note')).toContainText('✓ Updated the result cue on “House Vote”');
  const results = async () =>
    two.evaluate(async () => {
      const { loadShows } = await __noacgImport('/src/model/shows.ts');
      const show = loadShows()[0];
      return { cues: (show.cues ?? []).filter((c) => c.label.startsWith('Vote —')).map((c) => ({ id: c.id, source: c.sourceId })), mapped: Object.values(show.resultCues ?? {}) };
    });
  const before = await results();
  expect(before.cues).toHaveLength(1);

  // Its graphic loses the result fields (an edit made elsewhere): the next press makes a new cue on
  // the graphic chosen, with a note, and the old cue stays in the rundown.
  await two.evaluate(async (id) => {
    const { loadShows, addGraphicToShow } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows()[0];
    const g = show.graphics.find((x) => x.id === id)!;
    // The graphic updated in place (same name, same id), now without an Options field.
    addGraphicToShow(show.id, { ...g.template, fields: (g.template.fields ?? []).map((f) => (f.title === 'Options' ? { ...f, title: 'Rows' } : f)) }, { graphicId: g.id });
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    await commitDurableWrites();
  }, before.cues[0].source);
  await two.reload();
  await questionRow(two, 'Best goal?').getByTestId('question-row-text').click();
  await two.getByTestId('audience-round-stage').click();
  await expect(two.getByTestId('audience-note')).toContainText('no longer has the result fields');
  await two.getByTestId('result-choose-board').filter({ hasText: 'Sport Vote' }).click();
  await expect(two.getByTestId('audience-note')).toContainText('✓ The earlier result cue’s graphic no longer has the result fields, so this is a new one. Added a result cue on “Sport Vote”');
  const after = await results();
  expect(after.cues).toHaveLength(2);
  expect(after.mapped).toContain(after.cues.find((c) => c.id !== before.cues[0].id)!.id);
});

// ── QUESTIONS AND THEIR LIFECYCLE (docs/work-specs/interaction/spec.md, phase 1). The provider's
// rules are pinned in Node (scripts/interaction-lifecycle.test.mjs) and against the database in
// e2e/configured/audience-live.spec.ts; these are the operator's and a phone's walks. ──

/** The production's room as the local provider keeps it (src/audience/localAudience.ts). */
async function room(tab: Page, showId: string): Promise<{ rounds: { id: string; closedAt: string | null }[] } | null> {
  return tab.evaluate((id) => {
    const raw = window.localStorage.getItem('spx-gfx-audience-room');
    return raw ? (JSON.parse(raw).rooms?.[id] ?? null) : null;
  }, showId);
}

test('questions are written, browsed and changed safely, and the list survives a reload (AC-1, AC-2)', async ({ page }) => {
  await bootstrapGraphic(page, { category: 'Polls', name: 'House Vote' });
  const showId = await productionFor(page, 'Question Night');
  // Setup names the view Interaction, and so does the view itself.
  await page.getByTestId('production-setup').click();
  await expect(page.getByTestId('setup-audience')).toHaveText('Interaction…');
  await page.keyboard.press('Escape');
  const ws = await openWorkspace(page, 'audience');
  await expect(ws.getByRole('heading', { name: 'Interaction', exact: true })).toBeVisible();
  await expect(ws.getByText('Messages…')).toHaveCount(0);

  await addQuestion(ws, 'open', 'What should we ask the coach?');
  await addQuestion(ws, 'choice', 'Who wins?', ['Home', 'Away']);
  await addQuestion(ws, 'open', 'Where are you watching from');
  const texts = ws.getByTestId('question-row-text');
  await expect(texts).toHaveText(['What should we ask the coach?', 'Who wins?', 'Where are you watching from']);

  // Edit, then reorder by the menu and by the keyboard.
  await questionRow(ws, 'Where are you watching from').getByTestId('question-more').click();
  await ws.getByTestId('question-edit').click();
  await ws.getByTestId('question-text').fill('Where are you watching from?');
  await ws.getByTestId('question-save').click();
  await questionRow(ws, 'Where are you watching from?').getByTestId('question-more').click();
  await ws.getByTestId('question-move-up').click();
  await expect(texts).toHaveText(['What should we ask the coach?', 'Where are you watching from?', 'Who wins?']);
  await questionRow(ws, 'Who wins?').focus();
  await ws.keyboard.press('Alt+ArrowUp');
  await expect(texts).toHaveText(['What should we ask the coach?', 'Who wins?', 'Where are you watching from?']);

  // SELECTING changes nothing on phones or Program (R12): no round, no cue.
  const cuesBefore = await cueLabels(ws);
  await questionRow(ws, 'Who wins?').click();
  await expect(ws.getByTestId('question-selected-text')).toHaveText('Who wins?');
  expect((await room(ws, showId))?.rounds ?? []).toHaveLength(0);
  expect(await cueLabels(ws)).toEqual(cuesBefore);

  // Live, the words are locked even with no answers; answered, they stay locked after Stop.
  const vote = questionRow(ws, 'Who wins?');
  await goLive(ws, 'Who wins?');
  await vote.getByTestId('question-more').click();
  await expect(ws.getByTestId('question-edit')).toBeDisabled();
  await expect(ws.getByTestId('question-clear')).toBeDisabled(); // refused while live
  await ws.keyboard.press('Escape');
  await expect(ws.getByTestId('question-locked')).toBeVisible();
  await ws.getByTestId('audience-simulate-votes').click();
  await expect(vote.getByTestId('question-count')).toHaveText('3', { timeout: 10_000 });
  await stopLive(ws, 'Who wins?');
  await vote.getByTestId('question-more').click();
  await expect(ws.getByTestId('question-edit')).toBeDisabled();
  await ws.keyboard.press('Escape');

  // Going live again ASKS (owner, 2026-11-23), and nothing goes live until the operator chooses.
  // Continue the count keeps it going.
  const runAgain = ws.getByTestId('question-run-choice');
  await vote.getByTestId('question-go-live').click();
  await expect(runAgain).toContainText('“Who wins?” has 3 votes.');
  await expect(vote.getByTestId('question-live')).toHaveCount(0);
  await runAgain.getByTestId('question-run-cancel').click();
  await expect(runAgain).toHaveCount(0);
  await expect(vote.getByTestId('question-live')).toHaveCount(0);
  await vote.getByTestId('question-go-live').click();
  await runAgain.getByTestId('question-run-continue').click();
  await expect(vote.getByTestId('question-live')).toBeVisible();
  await expect(ws.getByTestId('audience-note')).toContainText('Its earlier 3 votes still count.');
  await expect(vote.getByTestId('question-count')).toHaveText('3');
  await ws.getByTestId('audience-simulate-votes').click();
  await expect(vote.getByTestId('question-count')).toHaveText('6', { timeout: 10_000 });
  await stopLive(ws, 'Who wins?');

  // Start a new count: it starts from zero, and the six are kept under Earlier counts, readable and
  // downloadable as a CSV (P1 AC-3, AC-5).
  await vote.getByTestId('question-go-live').click();
  await runAgain.getByTestId('question-run-new').click();
  await expect(vote.getByTestId('question-live')).toBeVisible();
  await expect(ws.getByTestId('audience-note')).toContainText('A new count starts from zero; the earlier 6 votes are kept under Earlier counts.');
  await expect(vote.getByTestId('question-count')).toHaveText('0');
  await expect(ws.getByTestId('earlier-count')).toHaveCount(1);
  await expect(ws.getByTestId('earlier-count-total')).toHaveText('6 votes');
  const [earlierCsv] = await Promise.all([ws.waitForEvent('download'), ws.getByTestId('earlier-count-export').click()]);
  expect(earlierCsv.suggestedFilename()).toMatch(/^votes-who-wins-\d{4}-\d{2}-\d{2}\.csv$/);
  const earlierLines = readFileSync((await earlierCsv.path())!, 'utf8').trim().split('\r\n');
  expect(earlierLines[0]).toBe('Time (UTC),Option,Answer,Source,Voter');
  expect(earlierLines.slice(1).map((l) => l.split(',').slice(1, 4).join(',')).sort()).toEqual([
    'A,Home,phone', 'A,Home,phone', 'A,Home,phone', 'A,Home,phone', 'B,Away,phone', 'B,Away,phone',
  ]);
  await ws.getByTestId('audience-simulate-votes').click();
  await expect(vote.getByTestId('question-count')).toHaveText('3', { timeout: 10_000 });
  await stopLive(ws, 'Who wins?');

  // Clear results takes two presses and leaves nothing of the current count; the earlier one stays,
  // and the words may then change.
  await vote.getByTestId('question-more').click();
  await ws.getByTestId('question-clear').click();
  await expect(ws.getByTestId('question-clear')).toHaveText('Press again to clear its results');
  await expect(vote.getByTestId('question-count')).toHaveText('3');
  await ws.getByTestId('question-clear').click();
  await expect(vote.getByTestId('question-count')).toHaveText('0');
  await expect(ws.getByTestId('earlier-count-total')).toHaveText('6 votes');
  await vote.getByTestId('question-more').click();
  await expect(ws.getByTestId('question-edit')).toBeEnabled();
  await ws.keyboard.press('Escape');

  // An answered Open question: Duplicate starts from zero; Delete (while live) stops it first and
  // keeps its answer under Earlier questions.
  await goLive(ws, 'What should we ask the coach?');
  await paste(ws, 'How is the knee?', 'Ana');
  const coach = questionRow(ws, 'What should we ask the coach?');
  await expect(coach.getByTestId('question-count')).toHaveText('1');
  await coach.getByTestId('question-more').click();
  await ws.getByTestId('question-duplicate').click();
  await expect(texts).toHaveText(['What should we ask the coach?', 'What should we ask the coach?', 'Who wins?', 'Where are you watching from?']);
  await expect(ws.getByTestId('question-count').nth(1)).toHaveText('0');
  await coach.first().getByTestId('question-more').click();
  await ws.getByTestId('question-delete').click();
  await expect(texts).toHaveText(['What should we ask the coach?', 'Who wins?', 'Where are you watching from?']);
  await expect(ws.getByTestId('question-live')).toHaveCount(0);
  await ws.getByTestId('message-question-filter').selectOption('earlier');
  await expect(ws.locator('.pd-aud-row')).toHaveCount(1);
  await expect(ws.locator('.pd-aud-row .pd-aud-body')).toHaveText('How is the knee?');

  // The list, its order and the edited words survive a reload.
  await settleDurableWrites(ws);
  await ws.reload();
  await expect(ws.getByTestId('question-row-text')).toHaveText(['What should we ask the coach?', 'Who wins?', 'Where are you watching from?']);

  // R27: a live question removed from the list elsewhere (here the Playout tab, as another device's
  // sync would) still has a Stop, and Stop takes phones back to the waiting text.
  await goLive(ws, 'Where are you watching from?');
  await page.evaluate(async (id) => {
    const { setShowQuestions } = await __noacgImport('/src/model/shows.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    setShowQuestions(id, (list) => list.filter((q) => q.text !== 'Where are you watching from?'));
    await commitDurableWrites();
  }, showId);
  const orphan = ws.getByTestId('question-orphan-live');
  await expect(orphan).toContainText('Where are you watching from?');
  await orphan.getByTestId('question-orphan-stop').click();
  await expect(orphan).toHaveCount(0);
  expect(((await room(ws, showId))?.rounds ?? []).filter((r) => !r.closedAt)).toHaveLength(0);
  await expect(page.getByTestId('live-cue-chip')).toContainText('nothing on air');

  // THE OPTION BUILDER (live-production-reliability P3, owner 2026-11-23): one row per option, two
  // to start. Enter adds the next row, Backspace in an empty one removes it, Alt+Up, the handle's
  // arrows and a drag reorder, a paste of several lines makes rows, eight is the most, and the draft
  // shows on a phone, drawn by the join page's own renderer, while it is written.
  await ws.getByTestId('question-add').click();
  await ws.getByTestId('question-type-choice').click();
  const composer = ws.getByTestId('question-composer');
  const fields = composer.getByTestId('question-option');
  const values = () => fields.evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value));
  const phone = composer.getByTestId('question-preview');
  const pasteInto = (field: Locator, text: string) =>
    field.evaluate((el, clip) => {
      const data = new DataTransfer();
      data.setData('text/plain', clip);
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }, text);
  await expect(fields).toHaveCount(2);
  await expect(composer.getByTestId('question-option-count')).toHaveCount(0);
  await expect(composer.getByTestId('question-results')).toHaveText('Results: counts and shares per option, for a vote board.');
  await ws.getByTestId('question-text').fill('Best snack?');
  await expect(phone.locator('.nj-prompt')).toHaveText('Best snack?');
  await fields.nth(0).fill('Crisps');
  await fields.nth(0).press('Enter');
  await expect(fields).toHaveCount(3);
  await expect(fields.nth(1)).toBeFocused();
  await ws.keyboard.type('Nuts');
  await ws.keyboard.press('Enter');
  await expect(fields).toHaveCount(4);
  await ws.keyboard.press('Backspace');
  await expect(fields).toHaveCount(3);
  await expect(fields.nth(1)).toBeFocused();
  await fields.nth(2).fill('Popcorn');
  await fields.nth(2).press('Alt+ArrowUp');
  await expect.poll(values).toEqual(['Crisps', 'Popcorn', 'Nuts']);
  await expect(fields.nth(1)).toBeFocused();
  // Each field is named by its letter, and so is each button on its row.
  await expect(composer.getByLabel('Option B', { exact: true })).toHaveValue('Popcorn');
  await expect(composer.getByRole('button', { name: 'Remove option C' })).toBeEnabled();
  await expect(phone.locator('.nj-opt')).toHaveText(['ACrisps', 'BPopcorn', 'CNuts']);

  // A paste of several lines into a new row: one row each, trimmed, blank lines dropped.
  await composer.getByTestId('question-option-add').click();
  await expect(fields.nth(3)).toBeFocused();
  await pasteInto(fields.nth(3), 'Fruit\r\nCake\n\n  Cheese ');
  await expect.poll(values).toEqual(['Crisps', 'Popcorn', 'Nuts', 'Fruit', 'Cake', 'Cheese']);
  await expect(fields.nth(5)).toBeFocused();
  await expect(composer.getByTestId('question-option-count')).toHaveText('6 of 8');
  // Past the most a vote takes, the paste fills what is left and says what it left out.
  await composer.getByTestId('question-option-add').click();
  await pasteInto(fields.nth(6), 'One\nTwo\nThree\nFour');
  await expect.poll(values).toEqual(['Crisps', 'Popcorn', 'Nuts', 'Fruit', 'Cake', 'Cheese', 'One', 'Two']);
  await expect(composer.getByTestId('question-option-dropped')).toHaveText('Only 8 options fit; 2 left out.');
  await expect(composer.getByTestId('question-option-count')).toHaveText('8 of 8');
  await expect(composer.getByTestId('question-option-add')).toBeDisabled();
  await fields.nth(7).press('Enter');
  await expect(fields).toHaveCount(8);
  await composer.getByRole('button', { name: 'Remove option H' }).click();
  await composer.getByRole('button', { name: 'Remove option G' }).click();
  await expect.poll(values).toEqual(['Crisps', 'Popcorn', 'Nuts', 'Fruit', 'Cake', 'Cheese']);
  await expect(composer.getByTestId('question-option-dropped')).toHaveCount(0);
  // The handle moves its row by the arrow keys, and by a drag.
  await composer.getByRole('button', { name: 'Move option A', exact: true }).press('ArrowDown');
  await expect.poll(values).toEqual(['Popcorn', 'Crisps', 'Nuts', 'Fruit', 'Cake', 'Cheese']);
  await expect(composer.getByRole('button', { name: 'Move option B', exact: true })).toBeFocused();
  await composer.getByTestId('question-option-grip').nth(5).dragTo(composer.getByTestId('question-option-row').nth(0));
  await expect.poll(values).toEqual(['Cheese', 'Popcorn', 'Crisps', 'Nuts', 'Fruit', 'Cake']);
  // The phone follows every change, the vote rule included.
  await expect(phone.locator('.nj-opt')).toHaveText(['ACheese', 'BPopcorn', 'CCrisps', 'DNuts', 'EFruit', 'FCake']);
  await composer.getByTestId('question-allow-change').uncheck();
  await expect(phone.getByTestId('nj-final')).toBeVisible();
  await composer.getByTestId('question-allow-change').check();
  await expect(phone.getByTestId('nj-final')).toHaveCount(0);
  await ws.getByTestId('question-save').click();
  const snack = questionRow(ws, 'Best snack?');
  await expect(snack).toHaveCount(1);
  await expect(ws.locator('.pd-aud-tally-label')).toHaveText(['Cheese', 'Popcorn', 'Crisps', 'Nuts', 'Fruit', 'Cake']);

  // Live, a question being edited shows its rows and changes none of them.
  await snack.getByTestId('question-more').click();
  await ws.getByTestId('question-edit').click();
  await expect.poll(values).toEqual(['Cheese', 'Popcorn', 'Crisps', 'Nuts', 'Fruit', 'Cake']);
  await goLive(ws, 'Best snack?');
  await expect(fields.first()).toHaveAttribute('readonly', '');
  await expect(composer.getByTestId('question-option-grip')).toHaveCount(0);
  await expect(composer.getByTestId('question-option-remove')).toHaveCount(0);
  await expect(composer.getByTestId('question-option-add')).toHaveCount(0);
  await expect(ws.getByTestId('question-save')).toBeDisabled();
  await expect(ws.getByTestId('question-locked')).toBeVisible();
  await stopLive(ws, 'Best snack?');
  await ws.getByTestId('question-cancel').click();
});

test('a Word question takes one word per phone, lists words by frequency, and airs only the shown words through Take (AC-14)', async ({ page, context }) => {
  // docs/work-specs/interaction/spec.md AC-14 and the Rules W1 to W9 in its phase 6 notes.
  await bootstrapGraphic(page, { name: 'House Q&A' });
  const showId = await productionFor(page, 'Word Night');
  await page.getByTestId('action-log').locator('summary').click();
  const log = page.getByTestId('action-log-row');
  const sent = await log.count();
  const ws = await openWorkspace(page, 'audience');
  const note = ws.getByTestId('audience-note');

  await addQuestion(ws, 'word', 'Sum up tonight in one word');
  await expect(questionRow(ws, 'Sum up tonight in one word').getByTestId('question-type')).toHaveText('Word');
  await goLive(ws, 'Sum up tonight in one word');

  // A phone: one word of at most 25 characters, once (W2, W3).
  const phone = await context.newPage();
  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.goto(`/join?rehearse=${showId}`);
  await expect(phone.locator('#join .nj-prompt')).toHaveText('Sum up tonight in one word');
  const word = phone.locator('#nj-word');
  const send = phone.locator('#join .nj-send');
  await word.fill('two words');
  await expect(phone.locator('#join .nj-count')).toHaveText('One word only');
  await expect(send).toBeDisabled();
  await word.fill('x'.repeat(26));
  await expect(phone.locator('#join .nj-count')).toHaveText('1 character too many');
  await expect(send).toBeDisabled();
  await word.fill(' Brilliant ');
  await send.click();
  await expect(phone.locator('#join .nj-word')).toHaveText('Brilliant');
  await expect(word).toHaveCount(0);
  await phone.reload();
  await expect(phone.locator('#join .nj-word')).toHaveText('Brilliant');
  await expect(phone.locator('#nj-word')).toHaveCount(0);

  // Listed by frequency (W1); words are not messages (W9).
  await ws.getByTestId('word-simulate').click(); // Exciting, Tense, Exciting, Loud
  await expect(ws.getByTestId('word-text')).toHaveText(['Exciting', 'Brilliant', 'Loud', 'Tense']);
  await expect(ws.getByTestId('word-count')).toHaveText(['2', '1', '1', '1']);
  await expect(questionRow(ws, 'Sum up tonight in one word').getByTestId('question-count')).toHaveText('5');
  await expect(ws.locator('.pd-aud-row')).toHaveCount(0);

  // A hidden word stays listed, struck through, and never reaches the cue (W6).
  await ws.getByTestId('word-row').filter({ hasText: 'Loud' }).getByTestId('word-hide').click();
  await expect(ws.getByTestId('word-row').filter({ hasText: 'Loud' })).toHaveClass(/hidden/);

  // Staging asks where, adds one word cloud cue with the shown words, and sends nothing (W7, W8).
  await ws.getByTestId('word-stage').click();
  await ws.getByTestId('word-choose-board').filter({ hasText: 'House Word Cloud' }).click();
  await expect(note).toContainText('✓ Added a word cloud cue on “House Word Cloud” with 3 words');
  await expect(ws.getByTestId('word-stage')).toHaveText('Add word cloud to rundown on House Word Cloud');
  const staged = async () =>
    ws.evaluate(async () => {
      const { loadShows } = await __noacgImport('/src/model/shows.ts');
      const show = loadShows()[0];
      const cues = (show.cues ?? []).filter((c) => c.label.startsWith('Words:'));
      return { count: cues.length, id: cues[0]?.id, values: cues[0]?.values ?? {} };
    });
  await expect.poll(async () => (await staged()).values.f2).toBe('Exciting | 2\nBrilliant | 1\nTense | 1');
  expect((await staged()).values.f1).toBe('Sum up tonight in one word');
  await settleDurableWrites(ws);
  await expect(log).toHaveCount(sent);

  // Only Take puts it on air, and air carries the shown words only.
  await page.locator('.pd-cue', { hasText: 'Words:' }).click();
  await page.getByTestId('verb-take').click();
  const program = page.frameLocator('[data-testid="program-stage"] iframe[title="House Word Cloud"]');
  const onAir = async () => (await program.locator('.audience-word').allTextContents()).sort();
  await expect.poll(onAir).toEqual(['Brilliant', 'Exciting', 'Tense']);
  await expect(log.first()).toContainText('Took “Words: Sum up tonight in one word”');
  const taken = await log.count();

  // A copy of the cue made before a Hide (the rundown's own clipboard) is held to it as well.
  const clip = await ws.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const { copyClip } = await __noacgImport('/src/model/cueClipboard.ts');
    const show = loadShows()[0];
    return copyClip(show, (show.cues ?? []).filter((c) => c.label.startsWith('Words:')).map((c) => c.id));
  });
  // A word hidden after the press leaves the cue too, so it never airs with the next Take or
  // Update; the write sends nothing (W6, W8).
  await ws.getByTestId('word-row').filter({ hasText: 'Tense' }).getByTestId('word-hide').click();
  await expect.poll(async () => (await staged()).values.f2).toBe('Exciting | 2\nBrilliant | 1');
  await expect(note).toContainText('If the cloud is on air, press Update');
  // Pasting the earlier copy brings no hidden word back (W11), then the copy is removed again.
  const pasted = await ws.evaluate(async (c) => {
    const { loadShows, pasteInRundown, removeShowCue } = await __noacgImport('/src/model/shows.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const show = loadShows()[0];
    const r = pasteInRundown(show.id, c as never, { end: true });
    await commitDurableWrites();
    const values = loadShows()[0].cues?.find((x) => x.id === r.cueIds[0])?.values.f2 ?? null;
    for (const id of r.cueIds) removeShowCue(show.id, id);
    await commitDurableWrites();
    await new Promise((res) => setTimeout(res));
    return { error: r.refused ?? r.error, values };
  }, clip);
  expect(pasted).toEqual({ error: null, values: 'Exciting | 2\nBrilliant | 1' });

  // A second press is a new snapshot on the same cue; Program changes only by Update (W7, W8).
  await ws.getByTestId('word-simulate').click(); // Fun, Exciting, Tense, Proud
  await expect(ws.getByTestId('word-text').first()).toHaveText('Exciting');
  await expect(ws.getByTestId('word-count').first()).toHaveText('3');
  await ws.getByTestId('word-stage').click();
  await expect(note).toContainText('✓ Updated the word cloud cue on “House Word Cloud”');
  await expect.poll(async () => (await staged()).values.f2).toBe('Exciting | 3\nBrilliant | 1\nFun | 1\nProud | 1');
  expect((await staged()).count).toBe(1);
  await stopLive(ws, 'Sum up tonight in one word');
  await settleDurableWrites(ws);
  await expect(log).toHaveCount(taken);
  expect(await onAir()).toEqual(['Brilliant', 'Exciting', 'Tense']);
  await page.getByTestId('verb-update').click();
  await expect.poll(onAir).toEqual(['Brilliant', 'Exciting', 'Fun', 'Proud']);
});

test('a word cloud press before the round\'s words are read writes nothing, and a hide that changes an unmapped cue says so (#2354)', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'House Q&A' });
  const showId = await productionFor(page, 'Word Reload');
  const ws = await openWorkspace(page, 'audience');
  const note = ws.getByTestId('audience-note');
  const q = 'One word for the night';
  await addQuestion(ws, 'word', q);
  await goLive(ws, q);
  await ws.getByTestId('word-simulate').click(); // Exciting, Tense, Exciting, Loud
  await expect(ws.getByTestId('word-text')).toHaveText(['Exciting', 'Loud', 'Tense']);
  await ws.getByTestId('word-stage').click();
  await ws.getByTestId('word-choose-board').filter({ hasText: 'House Word Cloud' }).click();
  await expect(note).toContainText('✓ Added a word cloud cue on “House Word Cloud” with 3 words');
  const cues = async () =>
    ws.evaluate(async () => {
      const { loadShows } = await __noacgImport('/src/model/shows.ts');
      return (loadShows()[0].cues ?? []).filter((c) => c.label.startsWith('Words:')).map((c) => c.values.f2 ?? '');
    });
  await expect.poll(cues).toEqual(['Exciting | 2\nLoud | 1\nTense | 1']);
  await stopLive(ws, q);
  const cueWords = async () => (await cues())[0].split('\n').map((l) => l.split(' | ')[0]);

  // A second Word question whose round the panel has not read, as after a reload during the round:
  // it is pointed at the same cue, every read the panel makes fails, then the provider answers again.
  const failReads = (fail: boolean) =>
    ws.evaluate(
      async ([id, on]) => {
        const { localAudienceFor } = await __noacgImport('/src/audience/localAudience.ts');
        const backend = localAudienceFor(id, '') as { wordCounts: (r: string) => Promise<unknown>; realWordCounts?: (r: string) => Promise<unknown> };
        backend.realWordCounts ??= backend.wordCounts;
        backend.wordCounts = on ? () => Promise.reject(new Error('read failed')) : backend.realWordCounts;
      },
      [showId, fail] as const,
    );
  const q2 = 'One word for the band';
  await addQuestion(ws, 'word', q2);
  await ws.evaluate(async (text) => {
    const { loadShows, upsertShow, showQuestions } = await __noacgImport('/src/model/shows.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const show = loadShows()[0];
    const cue = (show.cues ?? []).find((c) => c.label.startsWith('Words:'))!;
    const id = showQuestions(show).find((x) => x.text === text)!.id;
    upsertShow({ ...show, resultCues: { [id]: cue.id } });
    await commitDurableWrites();
    await new Promise((res) => setTimeout(res));
  }, q2);
  await failReads(true);
  await goLive(ws, q2);
  await ws.getByTestId('word-simulate').click();
  await expect(ws.getByTestId('word-empty')).toHaveText('No words yet.');
  await failReads(false);

  // The press reads and lists the words and leaves the cue as it was; the next press stages them.
  await ws.getByTestId('word-stage').click();
  await expect(note).toHaveText('The words are listed now and nothing was written. Press again to add them.');
  await expect(ws.getByTestId('word-text').first()).toBeVisible();
  await settleDurableWrites(ws);
  expect(await cues()).toEqual(['Exciting | 2\nLoud | 1\nTense | 1']);
  await ws.getByTestId('word-stage').click();
  await expect(note).toContainText('✓ Updated the word cloud cue on “House Word Cloud”');
  const listed = await ws.getByTestId('word-text').allTextContents();
  await expect.poll(cueWords).toEqual(listed);

  // A cue the question does not map (put in the rundown by hand) still loses a hidden word, and
  // the note says Update is needed for air.
  await ws.evaluate(async () => {
    const { loadShows, upsertShow } = await __noacgImport('/src/model/shows.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const show = loadShows()[0];
    upsertShow({ ...show, resultCues: {} });
    await commitDurableWrites();
    await new Promise((res) => setTimeout(res));
  });
  await ws.getByTestId('word-row').filter({ hasText: listed[0] }).getByTestId('word-hide').click();
  await expect.poll(cueWords).toEqual(listed.slice(1));
  await expect(note).toContainText('Hidden, and taken off the word cloud cue. If the cloud is on air, press Update');
  await stopLive(ws, q2);
});

test('a stale phone keeps its words, sees the new question, and files nothing until it sends again (AC-4, AC-7)', async ({ page, context }) => {
  await bootstrapGraphic(page, { name: 'House Q&A' });
  const showId = await productionFor(page, 'Phone Night');
  const ws = await openWorkspace(page, 'audience');
  await addQuestion(ws, 'open', 'First question');
  await addQuestion(ws, 'open', 'Second question');
  await addQuestion(ws, 'choice', 'Pick one', ['Red', 'Blue']);
  await goLive(ws, 'First question');

  // A rehearsal phone in this browser. Its clock is held, so it keeps what it last read until the
  // test lets its five-second poll run: that is what makes it stale.
  const phone = await context.newPage();
  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.clock.install();
  await phone.goto(`/join?rehearse=${showId}`);
  await expect(phone.locator('#join .nj-prompt')).toHaveText('First question');
  await phone.locator('#nj-body').fill('Typed for the first');

  await goLive(ws, 'Second question');
  await phone.locator('#join .nj-send').click();
  await expect(phone.locator('#join .nj-note')).toHaveText('That question has closed.');
  await expect(phone.locator('#join .nj-prompt')).toHaveText('Second question');
  await expect(phone.locator('#nj-body')).toHaveValue('Typed for the first');
  // Nothing was filed, under either question, until the viewer sends again.
  await expect(questionRow(ws, 'First question').getByTestId('question-count')).toHaveText('0');
  await expect(questionRow(ws, 'Second question').getByTestId('question-count')).toHaveText('0');
  await phone.locator('#join .nj-send').click();
  await expect(phone.locator('#join .nj-mine')).toContainText('Typed for the first');
  await expect(questionRow(ws, 'Second question').getByTestId('question-count')).toHaveText('1');

  // Paste files under the live Open question by default, or under none (AC-7).
  await expect(ws.getByTestId('paste-destination')).toHaveValue('live');
  await paste(ws, 'Pasted under the second');
  await ws.getByTestId('paste-destination').selectOption('none');
  await paste(ws, 'Pasted under none');
  await ws.getByTestId('message-question-filter').selectOption({ label: 'No question' });
  await expect(ws.locator('.pd-aud-row .pd-aud-body')).toHaveText(['Pasted under none']);

  // A vote: after Stop, Clear results, an edit and Go live again, a phone still showing the old
  // options is refused rather than counted against the new ones.
  await goLive(ws, 'Pick one');
  // Changing the live question never moved the earlier answers.
  await ws.getByTestId('message-question-filter').selectOption({ label: 'Second question' });
  await expect(ws.locator('.pd-aud-row .pd-aud-body')).toHaveText(['Typed for the first', 'Pasted under the second']);
  await phone.clock.runFor(7_000);
  await expect(phone.locator('#join .nj-opt')).toHaveCount(2);
  await phone.locator('#join .nj-opt').nth(1).click();
  await expect(phone.locator('#join .nj-opt').nth(1)).toHaveAttribute('aria-pressed', 'true');
  const pick = questionRow(ws, 'Pick one');
  // A tap only picks: nothing is counted until the viewer presses Vote.
  await expect(pick.getByTestId('question-count')).toHaveText('0');
  await phone.locator('#join .nj-send').click();
  await expect(phone.getByTestId('nj-voted')).toHaveText('Your vote: B Blue');
  await expect(pick.getByTestId('question-count')).toHaveText('1', { timeout: 10_000 });
  // An installed clock still runs by itself; PAUSED, the phone re-reads only when it sends or the
  // test runs its clock, so it keeps the old options however long the edit below takes. Paused here,
  // after the phone's last message, so its messages keep the times they were sent at.
  await phone.clock.pauseAt((await phone.evaluate(() => Date.now())) + 500);
  await stopLive(ws, 'Pick one');
  await pick.getByTestId('question-more').click();
  await ws.getByTestId('question-clear').click();
  await ws.getByTestId('question-clear').click();
  await expect(pick.getByTestId('question-count')).toHaveText('0');
  await pick.getByTestId('question-more').click();
  await ws.getByTestId('question-edit').click();
  await fillOptions(ws, ['Blue', 'Red', 'Green']);
  await ws.getByTestId('question-save').click();
  await goLive(ws, 'Pick one');
  await phone.locator('#join .nj-opt').nth(0).click(); // still the old "Red"
  await phone.locator('#join .nj-send').click();
  await expect(phone.locator('#join .nj-note')).toHaveText('That question has closed.');
  await expect(phone.locator('#join .nj-opt')).toHaveCount(3);
  await expect(pick.getByTestId('question-count')).toHaveText('0');
  await expect(page.getByTestId('live-cue-chip')).toContainText('nothing on air');
  // A thanks belongs to the question it was for (found on the phase 3 rehearsal walk): once the
  // room moves on, the phone does not keep saying "Your vote is in ... until voting closes".
  await phone.locator('#join .nj-opt').nth(2).click();
  await phone.locator('#join .nj-send').click();
  await expect(phone.locator('#join .nj-note')).toHaveText(/^Your vote is in\./);
  await stopLive(ws, 'Pick one');
  await phone.clock.runFor(7_000);
  await expect(phone.locator('#join .nj-waiting')).toBeVisible();
  await expect(phone.locator('#join .nj-note')).toHaveCount(0);

  // A vote that cannot be changed (owner, 2026-11-23): one checkbox in the composer, said on the
  // phone before the vote is sent, no change offered after; the export names the vote under a key
  // that is not the phone's token (P1 AC-1, AC-3).
  await ws.getByTestId('question-add').click();
  await ws.getByTestId('question-type-choice').click();
  await ws.getByTestId('question-text').fill('Final answer');
  await fillOptions(ws, ['Yes', 'No']);
  await expect(ws.getByTestId('question-allow-change')).toBeChecked();
  await ws.getByTestId('question-allow-change').uncheck();
  await ws.getByTestId('question-save').click();
  await goLive(ws, 'Final answer');
  await expect(ws.getByTestId('question-final')).toHaveText("A phone's first vote is final.");
  await phone.clock.runFor(7_000);
  await expect(phone.getByTestId('nj-final')).toHaveText("Your vote can't be changed after you send it.");
  await phone.locator('#join .nj-opt').nth(1).click();
  await phone.locator('#join .nj-send').click();
  await expect(phone.getByTestId('nj-voted')).toHaveText('Your vote: B No');
  await expect(phone.locator('#join .nj-send')).toHaveCount(0);
  await expect(phone.locator('#join .nj-opt').nth(0)).toBeDisabled();
  await expect(questionRow(ws, 'Final answer').getByTestId('question-count')).toHaveText('1', { timeout: 10_000 });
  const token = await phone.evaluate(() => localStorage.getItem('noacg-audience-device'));
  expect(token).toBeTruthy();
  const [csv] = await Promise.all([ws.waitForEvent('download'), ws.getByTestId('audience-export-votes').click()]);
  const text = readFileSync((await csv.path())!, 'utf8');
  expect(text.trim().split('\r\n').slice(1).map((l) => l.split(',').slice(1, 4).join(','))).toEqual(['B,No,phone']);
  expect(text).not.toContain(token!);
});

test('a waiting phone asks less often, and keeps the live pace for a while after a question', async ({ page, context }) => {
  await bootstrapGraphic(page, { name: 'House Q&A' });
  const showId = await productionFor(page, 'Pace Night');
  const ws = await openWorkspace(page, 'audience');
  await addQuestion(ws, 'choice', 'Pick one', ['Red', 'Blue']);
  const phone = await context.newPage();
  await phone.clock.install();
  await phone.goto(`/join?rehearse=${showId}`);
  await expect(phone.locator('#join .nj-waiting')).toBeVisible();
  await phone.clock.pauseAt((await phone.evaluate(() => Date.now())) + 500);
  // The wait started at load was the short one; from the next read on it is the long one.
  await phone.clock.runFor(6_000);
  await expect(ws.getByTestId('question-slow-start')).toHaveText('The next question takes up to about 20 seconds to reach phones.');
  await goLive(ws, 'Pick one');
  await expect(ws.getByTestId('audience-note')).toContainText('Phones show it within about 20 seconds.');
  await expect(ws.getByTestId('question-slow-start')).toHaveCount(0);
  await phone.clock.runFor(10_000);
  await expect(phone.locator('#join .nj-opt')).toHaveCount(0);
  await phone.clock.runFor(12_500);
  await expect(phone.locator('#join .nj-opt')).toHaveCount(2);

  // Live, and for five minutes after: every 5 seconds.
  await stopLive(ws, 'Pick one');
  await phone.clock.runFor(6_000);
  await expect(phone.locator('#join .nj-waiting')).toBeVisible();
  await phone.clock.runFor(4 * 60_000);
  await expect(ws.getByTestId('question-slow-start')).toHaveCount(0);
  await goLive(ws, 'Pick one');
  await expect(ws.getByTestId('audience-note')).toContainText('Phones show it within about 20 seconds.');
  await phone.clock.runFor(6_000);
  await expect(phone.locator('#join .nj-opt')).toHaveCount(2);
  await stopLive(ws, 'Pick one');
  await phone.clock.runFor(6 * 60_000);
  await goLive(ws, 'Pick one');

  // A phone taken out of a pocket asks at once, whatever its pace.
  await phone.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(phone.locator('#join .nj-opt')).toHaveCount(2);
});

test('a waiting phone whose read failed tries again soon, three times, then asks at its slow pace', async ({ page }) => {
  await page.clock.install();
  await phonePage(page);
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 500);
  await page.evaluate(async () => {
    const { mountJoinSurface } = await __noacgImport('/src/audience/joinSurface.ts');
    const w = window as unknown as { __reads: number; __down: boolean };
    w.__reads = 0;
    w.__down = false;
    const view = { productionName: 'Show', state: { open: false, mode: 'waiting', round: null, prompt: '' }, brand: null, mine: [], myVote: null };
    const refuse = async () => ({ ok: false });
    mountJoinSurface(document.getElementById('join')!, { load: async () => { w.__reads += 1; if (w.__down) throw new Error('offline'); return view; }, submit: refuse, vote: refuse });
  });
  const reads = () => page.evaluate(() => (window as unknown as { __reads: number }).__reads);
  await expect.poll(reads).toBe(1);
  await page.clock.runFor(6_000);
  await expect.poll(reads).toBe(2);
  await page.evaluate(() => { (window as unknown as { __down: boolean }).__down = true; });
  // The phone comes back with no network: that read, then three more within 5 seconds of each other.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(reads).toBe(3);
  await page.clock.runFor(17_000);
  await expect.poll(reads).toBe(6);
  await page.clock.runFor(10_000);
  expect(await reads()).toBe(6);
  await page.clock.runFor(12_500);
  await expect.poll(reads).toBe(7);
});

test('unpublished, Interaction offers Publish where phones would join and publishes nothing by itself (AC-8)', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'House Q&A' });
  const showId = await productionFor(page, 'Rehearsal');
  const ws = await openWorkspace(page, 'audience');
  const join = ws.getByTestId('interaction-join');
  await expect(join.getByTestId('join-unpublished')).toContainText('Phones can join once this production is published.');
  // This build has no backend: Publish says why it is off, and no sign-in prompt appears.
  await expect(join.getByTestId('join-publish')).toBeDisabled();
  await expect(join.getByTestId('join-publish')).toHaveAttribute('title', 'Publishing needs the cloud backend, and this build runs offline');
  await expect(ws.getByTestId('signin-prompt')).toHaveCount(0);
  await expect(join.getByTestId('join-rehearse')).toHaveAttribute('href', `/join?rehearse=${showId}`);

  // Everything but phones rehearses: questions, Go live, the preview, paste and Simulate.
  await addQuestion(ws, 'open', 'Rehearse me');
  await goLive(ws, 'Rehearse me');
  await ws.getByTestId('audience-preview-details').locator('summary').click();
  await expect(ws.getByTestId('audience-preview').locator('.nj-prompt')).toHaveText('Rehearse me');
  await paste(ws, 'A pasted answer');
  await simulateArrivals(ws);
  await expect(questionRow(ws, 'Rehearse me').getByTestId('question-count')).toHaveText('4');
  await settleDurableWrites(ws);
  const published = await ws.evaluate(async (id) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find((s) => s.id === id)!;
    return { hosted: show.hostedSlug ?? null, join: show.joinSlug ?? null };
  }, showId);
  expect(published).toEqual({ hosted: null, join: null });
});

test('a vote with nowhere to go offers a vote board instead of writing a cue nobody can read', async ({ page }) => {
  // The pool holds a name strap, not a vote board. Staging a tally into it would put a question in
  // a presenter's name field, so the press offers the catalog's vote boards (S5), and the board
  // picked arrives with one cue, which becomes the result cue.
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  await productionFor(page, 'No Board');
  const audience = await openWorkspace(page, 'audience');

  await addQuestion(audience, 'choice', 'Anything?', ['Yes', 'No']);
  await goLive(audience, 'Anything?');
  // Stopped with no result cue: the note offers nothing to take.
  await stopLive(audience, 'Anything?');
  await expect(audience.getByTestId('audience-note')).toHaveText('✓ Stopped. Phones show the waiting text.');
  await audience.getByTestId('audience-round-stage').click();
  await expect(audience.getByTestId('result-no-destination')).toBeVisible();
  const cues = async () =>
    page.evaluate(async () => {
      const { loadShows } = await __noacgImport('/src/model/shows.ts');
      return (loadShows()[0].cues ?? []).map((c) => ({ label: c.label, values: c.values }));
    });
  expect((await cues()).filter((c) => c.label.startsWith('Vote —'))).toHaveLength(0);

  // #2683: the first pick adds the board, then the counts cannot be read (the room reads as empty
  // for this one press). The board and its sample cue stay, and the retry, through the production's
  // own boards where the board is listed now, fills that cue rather than adding one beside it.
  await audience.evaluate(() => {
    const own = Storage.prototype.getItem;
    (window as unknown as { __roomRead: typeof own }).__roomRead = own;
    Storage.prototype.getItem = function (this: Storage, key: string) {
      return key === 'spx-gfx-audience-room' ? null : own.call(this, key);
    };
  });
  await audience.getByTestId('result-choose-board').filter({ hasText: 'House Vote' }).click();
  await expect(audience.getByTestId('audience-note')).toHaveText('The counts could not be read, so nothing was written. Try again.');
  await audience.evaluate(() => {
    Storage.prototype.getItem = (window as unknown as { __roomRead: Storage['getItem'] }).__roomRead;
  });
  await expect.poll(async () => (await cues()).filter((c) => c.label === 'House Vote')).toHaveLength(1);
  await audience.getByTestId('audience-round-stage').click();
  await audience.getByTestId('result-choose-graphic').filter({ hasText: 'House Vote' }).click();
  await expect(audience.getByTestId('audience-note')).toContainText('✓ Added a result cue on “House Vote”');
  await expect.poll(async () => (await cues()).filter((c) => c.label.startsWith('Vote —'))).toHaveLength(1);
  // The board's one seeded cue became the result cue: no extra sample cue was left behind.
  expect((await cues()).filter((c) => c.label === 'House Vote')).toHaveLength(0);
  expect((await cues()).some((c) => Object.values(c.values).includes('Anything?'))).toBe(true);
});

// ── A cue the rundown did not keep is said as such, never with a tick
// (components/never-report-save-storage-layer-has). The workspace is its own tab, so the refusal is
// armed on the whole browser context. ──

/** The cues of the one production, as the workspace's own tab has them. */
async function cueLabels(tab: Page): Promise<string[]> {
  return tab.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return (loadShows()[0].cues ?? []).map((c) => c.label);
  });
}

test('a message prepared while the rundown cannot save says so, stays unused, and prepares once on retry', async ({ page }) => {
  await armStorageFailure(page.context());
  await bootstrapGraphic(page, { name: 'House Q&A' });
  await productionFor(page, 'Phone In');
  const audience = await openWorkspace(page, 'audience');
  await simulateArrivals(audience);
  // All, not the inbox: a message that was used leaves the inbox, and this one must stay in view.
  await audience.getByTestId('audience-filter-all').click();
  const first = audience.locator('.pd-aud-row').first();
  await expect(first).toBeVisible();
  const before = await cueLabels(audience);

  // Where messages go is chosen first, so the refused write below is the cue's alone.
  await audience.getByTestId('message-target').selectOption({ label: 'House Q&A' });
  await settleDurableWrites(audience);

  await fillStorage(audience);
  await first.getByTestId('audience-prepare').click();
  await expect(audience.getByTestId('audience-note')).toContainText('No cue was prepared');
  await expect(audience.getByTestId('audience-note')).not.toContainText('✓');
  await expect(first.getByTestId('audience-used')).toHaveCount(0);
  expect(await cueLabels(audience)).toEqual(before);

  await freeStorage(audience);
  // The same with a slower save of something else beside it: the answer is still the cue's own (#1360).
  await refuseNextProductionSave(audience);
  await first.getByTestId('audience-prepare').click();
  await settleDurableWrites(audience);
  await expect(audience.getByTestId('audience-note')).toContainText('No cue was prepared');
  await expect(first.getByTestId('audience-used')).toHaveCount(0);
  await expect(audience.getByTestId('storage-alert')).toHaveCount(0);

  await first.getByTestId('audience-prepare').click();
  await expect(audience.getByTestId('audience-note')).toContainText('✓ Cue');
  await expect(first.getByTestId('audience-used')).toBeVisible();
  expect((await cueLabels(audience)).length).toBe(before.length + 1);
});

test('a result staged while the rundown cannot save says so, and staging again adds the cue once', async ({ page }) => {
  await armStorageFailure(page.context());
  await bootstrapGraphic(page, { category: 'Polls', name: 'House Vote' });
  await productionFor(page, 'Derby Night');
  const audience = await openWorkspace(page, 'audience');
  await addQuestion(audience, 'choice', 'Who wins the derby?', ['The home side', 'The visitors']);
  await goLive(audience, 'Who wins the derby?');
  await audience.getByTestId('audience-simulate-votes').click();
  await expect(audience.getByTestId('audience-tally-0')).toHaveText('2', { timeout: 10_000 });
  const votes = async () => (await cueLabels(audience)).filter((l) => l.startsWith('Vote —')).length;

  // Where results go is chosen first, so the refused write below is the cue's alone.
  await audience.getByTestId('audience-round-stage').click();
  await audience.getByTestId('result-choose-graphic').filter({ hasText: 'House Vote' }).click();
  await expect(audience.getByTestId('audience-note')).toContainText('✓ Added a result cue');
  expect(await votes()).toBe(1);
  // The cue is deleted, so the next press adds one, and that write is refused.
  await audience.evaluate(async () => {
    const { loadShows, removeShowCue } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows()[0];
    const cue = (show.cues ?? []).find((c) => c.label.startsWith('Vote —'))!;
    removeShowCue(show.id, cue.id);
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    await commitDurableWrites();
  });
  expect(await votes()).toBe(0);

  await fillStorage(audience);
  await audience.getByTestId('audience-round-stage').click();
  await expect(audience.getByTestId('audience-note')).toContainText('No result');
  await expect(audience.getByTestId('audience-note')).not.toContainText('✓');
  expect(await votes()).toBe(0);

  await freeStorage(audience);
  await audience.getByTestId('audience-round-stage').click();
  await expect(audience.getByTestId('audience-note')).toContainText('✓ The earlier result cue was deleted, so this is a new one. Added a result cue');
  expect(await votes()).toBe(1);

  // Re-staging a cue that exists: a refused update is said, and no second cue appears.
  await fillStorage(audience);
  await audience.getByTestId('audience-round-stage').click();
  await expect(audience.getByTestId('audience-note')).toContainText('was not updated');
  expect(await votes()).toBe(1);
});

test('Now and Next are retired: a message reaches the host page by being taken, so its menu has no second way (host-page owner decision 2)', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'House Q&A' });
  await productionFor(page, 'Autocue');
  const audience = await openWorkspace(page, 'audience');
  await simulateArrivals(audience);
  const rows = audience.locator('.pd-aud-row');
  await expect(rows).toHaveCount(3);
  await rows.first().getByTestId('audience-more').click();
  await expect(audience.getByTestId('audience-shortlist')).toBeVisible();
  await expect(audience.getByTestId('audience-presenter-now')).toHaveCount(0);
  await expect(audience.getByTestId('audience-presenter-next')).toHaveCount(0);
});

test('the host page draws the note first, then each item newest first, a quiz with its answer and a vote with its counts (host-page D5, AC-3, AC-4, AC-5)', async ({ page }) => {
  await phonePage(page);
  const draw = (view: Record<string, unknown>) =>
    page.evaluate(async (v) => {
      const { renderHost, readHostView } = await __noacgImport('/src/audience/hostView.ts');
      const { ensureJoinStyle } = await __noacgImport('/src/audience/joinSurface.ts');
      ensureJoinStyle(document);
      renderHost(document.getElementById('join')!, readHostView(v));
    }, view);
  const root = page.locator('#join');

  // Before the Host tab has set it up, the page says so rather than looking like a quiet show.
  await draw({ name: 'Friday Night Live', setup: false, note: '', items: [] });
  await expect(root).toContainText('The operator has not set up this page yet.');
  await draw({ name: 'Friday Night Live', setup: true, note: '', items: [] });
  await expect(root).toContainText('Nothing on air for you yet.');

  await draw({
    name: 'Friday Night Live',
    setup: true,
    note: 'Wrap up in two minutes',
    items: [
      { g: 'Q&A', kind: 'message', answer: null, fields: [{ label: 'Name', value: 'Mia' }, { label: 'Message', value: 'Who scores first?' }] },
      {
        g: 'Quiz',
        kind: 'quiz',
        answer: 'B',
        fields: [
          { label: 'Question', value: 'Capital of Finland?' },
          { label: 'Answer A', value: 'Turku' },
          { label: 'Answer B', value: 'Helsinki' },
        ],
      },
    ],
  });
  // The note is first and largest; the items follow in the server's order, newest first.
  const blocks = root.locator('.nj-card');
  await expect(blocks).toHaveCount(3);
  await expect(blocks.nth(0)).toHaveAttribute('data-testid', 'host-note');
  await expect(blocks.nth(0)).toContainText('Wrap up in two minutes');
  await expect(blocks.nth(1)).toContainText('Message');
  await expect(blocks.nth(1)).toContainText('Who scores first?');
  await expect(blocks.nth(2)).toContainText('Capital of Finland?');
  await expect(blocks.nth(2)).toContainText('B · Helsinki');
  await expect(page.getByTestId('host-answer')).toHaveText('Answer: B · Helsinki');
  const size = (sel: string) => page.locator(sel).first().evaluate((n) => parseFloat(getComputedStyle(n).fontSize));
  expect(await size('.nj-host-note .nj-prompt')).toBeGreaterThan(await size('[data-kind="message"] .nj-prompt'));

  // AC-4: a vote's counts reach the host before air, marked so, among the items by its time; the
  // mark goes once the result is on air. A chosen graphic is headed by its own name.
  const strap = { g: 'Guest strap', kind: 'chosen', answer: null, at: 300, fields: [{ label: 'Name', value: 'Mia Virtanen' }] };
  const older = { g: 'Q&A', kind: 'message', answer: null, at: 100, fields: [{ label: 'Message', value: 'Who scores first?' }] };
  const round = { question: 'Who wins?', options: ['Home', 'Away with a label long enough to fill the whole line'], counts: [1, 1234], total: 1235, open: true, onAir: false, at: 200 };
  await draw({ name: 'Friday Night Live', setup: true, note: '', items: [strap, older], round });
  await expect(blocks).toHaveCount(3);
  await expect(blocks.nth(0)).toContainText('Guest strap');
  await expect(blocks.nth(0)).toContainText('Mia Virtanen');
  await expect(blocks.nth(1)).toHaveAttribute('data-testid', 'host-round');
  await expect(blocks.nth(1).locator('li')).toHaveText(['Home1', 'Away with a label long enough to fill the whole line1234']);
  // A long label wraps; its count stays on one line.
  const countHeights = await blocks.nth(1).locator('b').evaluateAll((all) => all.map((n) => Math.round(n.getBoundingClientRect().height)));
  expect(countHeights[1]).toBe(countHeights[0]);
  await expect(blocks.nth(1)).toContainText('1235 votes');
  await expect(page.getByTestId('host-not-on-air')).toHaveText('Not on air');
  await draw({ name: 'Friday Night Live', setup: true, note: '', items: [], round: { ...round, open: false, onAir: true } });
  await expect(page.getByTestId('host-round')).toContainText('Question, closed');
  await expect(page.getByTestId('host-not-on-air')).toHaveCount(0);
  // An Open or a Word question has no counts, so nothing says they are waiting to air.
  await draw({ name: 'Friday Night Live', setup: true, note: '', items: [], round: { ...round, options: [], counts: [], total: 0 } });
  await expect(page.getByTestId('host-round')).toContainText('Who wins?');
  await expect(page.getByTestId('host-round')).not.toContainText('votes');
  await expect(page.getByTestId('host-not-on-air')).toHaveCount(0);
  // Read-only: nothing on the host page takes input.
  await expect(root.locator('button, input, textarea, form')).toHaveCount(0);
});

// ── PASTE AND SAFE STAGING (docs/work-specs/data-sources/spec.md C0; audience-flow AC-1, AC-2,
// AC-3, AC-6, AC-8). The staging itself is pinned in Node (scripts/message-staging.test.mjs);
// these are the journeys around it. ──

/** The production as this tab's store has it: its graphics and cues, plain. */
async function record(tab: Page, showId: string) {
  return tab.evaluate(async (id) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find((s) => s.id === id)!;
    return {
      graphics: show.graphics.map((g) => ({ id: g.id, name: g.name, fields: (g.template.fields ?? []).map((f) => ({ field: f.field, title: f.title ?? '' })) })),
      cues: (show.cues ?? []).map((c) => ({ id: c.id, sourceId: c.sourceId, label: c.label, values: c.values, stagedFrom: c.stagedFrom ?? null })),
      bindings: show.bindings ?? {},
    };
  }, showId);
}

/** A field id on a pool graphic, by its title. */
function fieldOf(rec: Awaited<ReturnType<typeof record>>, graphic: string, title: string): string {
  const g = rec.graphics.find((x) => x.name === graphic)!;
  return g.fields.find((f) => f.title === title)!.field;
}

test('#1313, #2334: with only a scoreboard, Prepare adds no cue and offers the Q&A cards; one press adds the card and its cue, without its sample answer, airing nothing', async ({ page }) => {
  // The walk of 2026-10-16: a new production holding one scoreboard. "Send to rundown" put the
  // viewer's question into the scoreboard as Team A, because the fallback took the first graphic
  // and its first text field. Restoring that fallback in stageMessage fails this test.
  await bootstrapGraphic(page, { name: 'House Scorebug' });
  const showId = await productionFor(page, 'Derby');
  const before = await record(page, showId);
  expect(before.cues).toHaveLength(1);

  const messages = await openWorkspace(page, 'audience');
  await expect(messages.getByRole('heading', { name: 'Interaction', exact: true })).toBeVisible();
  await paste(messages, 'Who scores first?', 'Mia');
  const row = messages.locator('.pd-aud-row').first();
  await row.getByTestId('audience-prepare').click();
  await expect(row.getByTestId('audience-no-destination')).toBeVisible();
  await expect(row.getByTestId('audience-choose-card')).toHaveText(['House Q&A', 'Sport Q&A', 'Glass Q&A', 'Clean Q&A']);
  // Asking wrote nothing: the scoreboard's cue is as it was and no cue was added.
  expect((await record(messages, showId)).cues).toEqual(before.cues);

  await row.getByTestId('audience-choose-card').first().click();
  await expect(messages.getByTestId('audience-note')).toContainText('✓ Cue “Who scores first?” is ready on');
  await expect(messages.getByTestId('audience-note')).toContainText('It airs when you Take it');
  await settleDurableWrites(messages);
  const after = await record(messages, showId);
  expect(after.graphics).toHaveLength(2);
  const card = after.graphics.find((g) => g.id !== before.graphics[0].id)!;
  // One card, one cue on it, holding the message; the scoreboard's cue is untouched.
  const onCard = after.cues.filter((c) => c.sourceId === card.id);
  expect(onCard).toHaveLength(1);
  expect(onCard[0].values[fieldOf(after, card.name, 'Question')]).toBe('Who scores first?');
  expect(onCard[0].values[fieldOf(after, card.name, 'Asked by')]).toBe('Mia');
  // #2334: the card's sample Answer and Source do not stay under a viewer's question.
  expect(onCard[0].values[fieldOf(after, card.name, 'Answer')]).toBe('');
  expect(onCard[0].values[fieldOf(after, card.name, 'Source')]).toBe('');
  expect(after.cues.find((c) => c.id === before.cues[0].id)).toEqual(before.cues[0]);
  await expect(page.getByTestId('live-cue-chip')).toContainText('nothing on air');
});

test('a pasted message airs exactly as prepared; a second message, an edit and a new arrival cannot change it', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'House Q&A' });
  const showId = await productionFor(page, 'Paste Night');
  const messages = await openWorkspace(page, 'audience');

  // Paste needs no open audience, no publish and no account; Source and Reference stay off air.
  await paste(messages, 'First question?', 'Ana');
  await paste(messages, 'Second question?', 'Ben');
  const rows = messages.locator('.pd-aud-row');
  await expect(rows).toHaveCount(2);
  await prepare(rows.first(), 'House Q&A');
  await expect(messages.getByTestId('audience-note')).toContainText('✓ Cue “First question?”');

  await settleDurableWrites(messages);
  const program = page.frameLocator('[data-testid="program-stage"] iframe');
  await page.locator('.pd-cue', { hasText: 'First question?' }).first().click();
  await page.getByTestId('verb-take').click();
  await expect(program.locator('body')).toContainText('First question?');
  await expect(program.locator('body')).toContainText('Ana');
  await expect(program.locator('body')).not.toContainText('Pasted');

  // A second message on the same card, an edit of the first message and a new arrival.
  await messages.getByTestId('audience-filter-all').click();
  await messages.locator('.pd-aud-row', { hasText: 'Second question?' }).getByTestId('audience-prepare').click();
  await expect(messages.getByTestId('audience-note')).toContainText('✓ Cue “Second question?”');
  await messages.locator('.pd-aud-row', { hasText: 'First question?' }).getByTestId('audience-edit-body').fill('Edited after preparing');
  await paste(messages, 'A late arrival', 'Cy');
  await settleDurableWrites(messages);

  const rec = await record(messages, showId);
  const question = fieldOf(rec, 'House Q&A', 'Question');
  const prepared = rec.cues.filter((c) => c.stagedFrom);
  expect(prepared.map((c) => c.values[question])).toEqual(['First question?', 'Second question?']);
  await expect(program.locator('body')).toContainText('First question?');
  await expect(program.locator('body')).not.toContainText('Second question?');

  // A double press makes one cue.
  const late = messages.locator('.pd-aud-row', { hasText: 'A late arrival' });
  await late.getByTestId('audience-prepare').dblclick();
  await expect(messages.getByTestId('audience-note')).toContainText('✓ Cue “A late arrival”');
  await settleDurableWrites(messages);
  expect((await record(messages, showId)).cues.filter((c) => c.values[question] === 'A late arrival')).toHaveLength(1);

  // A used message prepares again only when asked: "Prepare again" makes the deliberate second cue.
  // (Pasting put the list back on Inbox, where a used message is not shown.)
  await messages.getByTestId('audience-filter-all').click();
  await expect(late.getByTestId('audience-prepare')).toBeDisabled();
  await fromMenu(messages, late, 'audience-prepare-again');
  await settleDurableWrites(messages);
  expect((await record(messages, showId)).cues.filter((c) => c.values[question] === 'A late arrival')).toHaveLength(2);
});

test('an Open question\'s approved answers reach a lower third one at a time and a card wall all at once, from its own row; an unapproved one never does (#3425)', async ({ page }, info) => {
  await bootstrapGraphic(page, { name: 'House Q&A' });
  const showId = await productionFor(page, 'Open Answers');
  const ws = await openWorkspace(page, 'audience');
  const row = await addQuestion(ws, 'open', 'What should we ask the panel?');
  await goLive(ws, 'What should we ask the panel?');
  await row.click();

  // Five answers in, pasted into the live question.
  for (const [i, name] of ['Ana', 'Ben', 'Cy', 'Dan', 'Eve'].entries()) await paste(ws, `Answer ${i + 1} from the room`, name);
  const panel = ws.getByTestId('open-answers');
  const answer = (n: number) => panel.getByTestId('open-answer').filter({ hasText: `Answer ${n} from the room` });
  await expect(panel.getByTestId('open-answer')).toHaveCount(5);
  await expect(panel.getByTestId('answers-strip-stage')).toHaveCount(0); // nothing approved yet

  // One by one, a reject, then Approve all for the rest the operator sees.
  await answer(1).getByTestId('answer-approve').click();
  await expect(answer(1).getByTestId('answer-show')).toBeVisible();
  await answer(3).getByTestId('answer-reject').click();
  await expect(panel.getByTestId('open-answer')).toHaveCount(4);
  await panel.getByTestId('answers-approve-all').click();
  await expect(panel.getByTestId('answer-approve')).toHaveCount(0);
  // A sixth arrives after Approve all and is left waiting.
  await paste(ws, 'Answer 6 not approved', 'Fay');
  await expect(answer(4).getByTestId('answer-show')).toBeVisible();
  await expect(panel.getByTestId('open-answer').filter({ hasText: 'Answer 6 not approved' }).getByTestId('answer-approve')).toBeVisible();

  // Choose answer 2 for the lower third: the first press asks where messages go.
  await answer(2).getByTestId('answer-show').click();
  await panel.getByTestId('audience-choose-graphic').filter({ hasText: 'House Q&A' }).click();
  await expect(ws.getByTestId('audience-note')).toContainText('Added a lower third cue on “House Q&A”');
  await expect(answer(2).getByTestId('answer-on-strip')).toBeVisible();
  await expect(panel.getByTestId('answers-strip-at')).toHaveText('2 of 4');
  await expect(panel.getByTestId('answers-strip-stage')).toHaveText('Add lower third to rundown on House Q&A');
  await panel.screenshot({ path: info.outputPath('open-answers-row.png') });

  // Nothing aired; the operator takes the one cue in Playout.
  await settleDurableWrites(ws);
  // One monitor frame per graphic on air: the card's, and later the wall's.
  const program = page.frameLocator('[data-testid="program-stage"] iframe[title="House Q&A"]');
  await expect(page.getByTestId('live-cue-chip')).toContainText('nothing on air');
  await page.locator('.pd-cue', { hasText: 'Answer: What should we ask the panel?' }).first().click();
  await page.getByTestId('verb-take').click();
  await expect(program.locator('body')).toContainText('Answer 2 from the room');
  await expect(program.locator('body')).toContainText('Ben');
  await expect(program.locator('body')).not.toContainText('Sample answer');
  await page.screenshot({ path: info.outputPath('open-answer-lower-third.png') });

  // Next: the same cue now holds answer 4 (3 was rejected); Update moves it on air.
  await panel.getByTestId('answers-strip-next').click();
  await expect(answer(4).getByTestId('answer-on-strip')).toBeVisible();
  await expect(panel.getByTestId('answers-strip-at')).toHaveText('3 of 4');
  await settleDurableWrites(ws);
  await page.getByTestId('verb-update').click();
  await expect(program.locator('body')).toContainText('Answer 4 from the room');
  // Previous steps back; the last approved answer clamps Next.
  await panel.getByTestId('answers-strip-prev').click();
  await expect(answer(2).getByTestId('answer-on-strip')).toBeVisible();
  await answer(5).getByTestId('answer-show').click();
  await expect(panel.getByTestId('answers-strip-next')).toBeDisabled();

  // All approved answers on a full-screen wall, from the same row: the first press asks where.
  await panel.getByTestId('answers-wall-stage').click();
  await panel.getByTestId('wall-choose-board').filter({ hasText: 'House Answer Wall' }).click();
  await expect(ws.getByTestId('audience-note')).toContainText('Added an answer wall cue on “House Answer Wall” with 4 approved answers');
  await expect(panel.getByTestId('answers-wall-stage')).toHaveText('Add answer wall to rundown on House Answer Wall');
  await settleDurableWrites(ws);
  await page.locator('.pd-cue', { hasText: 'Answers: What should we ask the panel?' }).first().click();
  await page.getByTestId('verb-take').click();
  const wallProgram = page.frameLocator('[data-testid="program-stage"] iframe[title="House Answer Wall"]');
  const wall = wallProgram.locator('.audience-wall');
  await expect(wall.locator('.audience-card')).toHaveCount(4);
  for (const n of [1, 2, 4, 5]) await expect(wall).toContainText(`Answer ${n} from the room`);
  await expect(wall).not.toContainText('Answer 3 from the room');
  await expect(wall).not.toContainText('Answer 6 not approved');
  await page.screenshot({ path: info.outputPath('open-answer-wall.png') });

  // Rejecting the answer the lower third holds empties its cue rather than leaving it there, and
  // the wall cue is written again without it.
  await answer(5).getByTestId('answer-reject').click();
  await expect(ws.getByTestId('audience-note')).toContainText('empty now');
  await settleDurableWrites(ws);
  const rec = await record(ws, showId);
  const strips = rec.cues.filter((c) => c.label.startsWith('Answer:'));
  expect(strips).toHaveLength(1);
  const walls = rec.cues.filter((c) => c.label.startsWith('Answers:'));
  expect(walls).toHaveLength(1);
  expect(Object.values(walls[0].values).join('\n')).toContain('Answer 4 from the room');
  const values = [...Object.values(strips[0].values), ...Object.values(walls[0].values)].join('\n');
  for (const never of ['Answer 3 from the room', 'Answer 5 from the room', 'Answer 6 not approved']) expect(values).not.toContain(never);
  // A moderation fix to the wording of an answer on the wall reaches the wall cue once typing stops.
  await ws.getByTestId('audience-filter-all').click();
  await ws.locator('.pd-aud-row', { has: ws.locator('.pd-aud-author', { hasText: /^Dan$/ }) }).getByTestId('audience-edit-body').fill('Answer 4, tidied for air');
  await expect
    .poll(async () => {
      await settleDurableWrites(ws);
      const now = await record(ws, showId);
      return Object.values(now.cues.find((c) => c.label.startsWith('Answers:'))!.values).join('\n');
    })
    .toContain('Answer 4, tidied for air');
  for (const frame of [program, wallProgram]) {
    await expect(frame.locator('body')).not.toContainText('Answer 3 from the room');
    await expect(frame.locator('body')).not.toContainText('Answer 6 not approved');
  }
});

test('a reject or anonymise made elsewhere rewrites the lower third this tab holds the answer on, with nothing pressed here (#3448)', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'House Q&A' });
  const showId = await productionFor(page, 'Two Desks Answers');
  const one = await openWorkspace(page, 'audience');
  const row = await addQuestion(one, 'open', 'What should we ask next?');
  await goLive(one, 'What should we ask next?');
  await row.click();
  for (const [i, name] of ['Ana', 'Ben'].entries()) await paste(one, `Answer ${i + 1} from the desk`, name);
  const panel = one.getByTestId('open-answers');
  await panel.getByTestId('answers-approve-all').click();
  const answer = (tab: Page, n: number) => tab.getByTestId('open-answers').getByTestId('open-answer').filter({ hasText: `Answer ${n} from the desk` });
  await answer(one, 1).getByTestId('answer-show').click();
  await panel.getByTestId('audience-choose-graphic').filter({ hasText: 'House Q&A' }).click();
  await expect(answer(one, 1).getByTestId('answer-on-strip')).toBeVisible();
  await settleDurableWrites(one);
  const strip = async () => (await record(one, showId)).cues.find((c) => c.label.startsWith('Answer:'))!;
  expect(Object.values((await strip()).values).join('\n')).toContain('Answer 1 from the desk');

  // Moderation made elsewhere goes straight to the audience provider, as another device's operator,
  // a presenter or a chat source does: no page that holds this record follows it. Here the Playout
  // tab writes it. Nothing is pressed in the Interaction tab.
  const held = (await strip()).stagedFrom!.candidateId;
  const elsewhere = (p: { status?: 'rejected' | 'approved'; anonymize?: boolean }) =>
    page.evaluate(
      async ([id, answerId, change]) => {
        const { localAudienceFor } = await __noacgImport('/src/audience/localAudience.ts');
        await localAudienceFor(id, '').update(answerId, change);
        await new Promise((r) => setTimeout(r));
      },
      [showId, held, p] as const,
    );
  const onCue = async () => {
    await settleDurableWrites(one);
    const cue = await strip();
    return { values: Object.values(cue.values).join('\n'), held: cue.stagedFrom?.candidateId ?? null };
  };

  // An anonymise elsewhere replaces the name on the cue and keeps the answer.
  expect((await onCue()).values).toContain('Ana');
  await elsewhere({ anonymize: true });
  await expect.poll(onCue).toEqual({ values: expect.stringContaining('Anonymous'), held });
  expect((await onCue()).values).not.toContain('Ana');
  expect((await onCue()).values).toContain('Answer 1 from the desk');

  // A reject elsewhere empties the cue.
  await elsewhere({ status: 'rejected' });
  await expect(answer(one, 1)).toHaveCount(0);
  await expect.poll(onCue).toEqual({ values: expect.not.stringContaining('Answer 1 from the desk'), held: null });
  await expect(one.getByTestId('audience-note')).toContainText('empty now');
  // The other answer was never on the cue and stays as it was.
  await expect(answer(one, 2).getByTestId('answer-show')).toBeVisible();

  // Approved again elsewhere and shown again here, a second reject elsewhere empties the cue again.
  await elsewhere({ status: 'approved' });
  await answer(one, 1).getByTestId('answer-show').click();
  await expect(answer(one, 1).getByTestId('answer-on-strip')).toBeVisible();
  await expect.poll(onCue).toEqual({ values: expect.stringContaining('Answer 1 from the desk'), held });
  await elsewhere({ status: 'rejected' });
  await expect(answer(one, 1)).toHaveCount(0);
  await expect.poll(onCue).toEqual({ values: expect.not.stringContaining('Answer 1 from the desk'), held: null });
});

/** An Open question live with two approved answers, the first on its lower third and both on its
 *  answer wall, and a hook that changes the audience provider as another device would (#3499). */
async function twoDesksWall(page: Page, name: string) {
  await bootstrapGraphic(page, { name: 'House Q&A' });
  const showId = await productionFor(page, name);
  const one = await openWorkspace(page, 'audience');
  const row = await addQuestion(one, 'open', 'What should we ask next?');
  await goLive(one, 'What should we ask next?');
  await row.click();
  for (const [i, who] of ['Ana', 'Ben'].entries()) await paste(one, `Answer ${i + 1} from the desk`, who);
  const panel = one.getByTestId('open-answers');
  await panel.getByTestId('answers-approve-all').click();
  const answer = (n: number) => panel.getByTestId('open-answer').filter({ hasText: `Answer ${n} from the desk` });
  await answer(1).getByTestId('answer-show').click();
  await panel.getByTestId('audience-choose-graphic').filter({ hasText: 'House Q&A' }).click();
  await expect(answer(1).getByTestId('answer-on-strip')).toBeVisible();
  await panel.getByTestId('answers-wall-stage').click();
  await panel.getByTestId('wall-choose-board').filter({ hasText: 'House Answer Wall' }).click();
  await expect(one.getByTestId('audience-note')).toContainText('with 2 approved answers');
  const cues = async () => {
    await settleDurableWrites(one);
    const rec = await record(one, showId);
    const text = (prefix: string) => Object.values(rec.cues.find((c) => c.label.startsWith(prefix))!.values).join('\n');
    return { strip: text('Answer:'), wall: text('Answers:') };
  };
  // Straight to the audience provider, as another device's operator, a presenter or a chat source
  // does: no page that holds this record follows it, and nothing is pressed in this tab.
  const elsewhere = (verb: 'update' | 'stop' | 'clearResults', arg: unknown, change?: unknown) =>
    page.evaluate(
      async ([id, v, a, c]) => {
        const { localAudienceFor } = await __noacgImport('/src/audience/localAudience.ts');
        const audience = localAudienceFor(id, '');
        if (v === 'stop') {
          const round = (await audience.rounds()).find((r: { question: string; closedAt: string | null }) => r.question === a && !r.closedAt);
          await audience.stop(round.id);
        } else if (v === 'clearResults') {
          const round = (await audience.rounds()).find((r: { question: string }) => r.question === a);
          await audience.clearResults(round.questionId);
        } else await audience.update(a, c);
        await new Promise((r) => setTimeout(r));
      },
      [showId, verb, arg, change] as const,
    );
  const answerId = async (body: string) =>
    page.evaluate(
      async ([id, b]) => {
        const { localAudienceFor } = await __noacgImport('/src/audience/localAudience.ts');
        return (await localAudienceFor(id, '').list()).find((s: { body: string }) => s.body === b).id as string;
      },
      [showId, body] as const,
    );
  return { one, cues, elsewhere, answerId };
}

test('a reject or anonymise made elsewhere rewrites the answer wall cue of its round, with nothing pressed here (#3499)', async ({ page }) => {
  const { one, cues, elsewhere, answerId } = await twoDesksWall(page, 'Two Desks Wall');
  expect((await cues()).wall).toContain('Answer 2 from the desk | Ben');

  // An anonymise elsewhere replaces the real name on the wall and keeps the answer.
  const ben = await answerId('Answer 2 from the desk');
  await elsewhere('update', ben, { anonymize: true });
  await expect.poll(async () => (await cues()).wall).toContain('Answer 2 from the desk | Anonymous');
  expect((await cues()).wall).not.toContain('Ben');

  // A reject elsewhere takes the answer off the wall; the other card stays.
  await elsewhere('update', ben, { status: 'rejected' });
  await expect.poll(async () => (await cues()).wall).not.toContain('Answer 2 from the desk');
  expect((await cues()).wall).toContain('Answer 1 from the desk | Ana');
  await expect(one.getByTestId('audience-note')).toContainText('answer wall cue');
});

test('a wall card the operator retyped keeps its text when another answer is anonymised elsewhere or rejected here (#3513)', async ({ page }) => {
  const { one, cues, elsewhere, answerId } = await twoDesksWall(page, 'Two Desks Tidied');
  // The wall cue is written in the Interaction tab: wait for its save, then for this tab to hear of it.
  expect((await cues()).wall).toContain('Answer 1 from the desk | Ana');
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const { loadShows } = await __noacgImport('/src/model/shows.ts');
        const show = loadShows().find((s: { name: string }) => s.name === 'Two Desks Tidied');
        return !!show?.cues.some((c: { label: string; stagedFrom?: unknown }) => c.label.startsWith('Answers:') && c.stagedFrom);
      }),
    )
    .toBe(true);
  // The operator tidies Ana's card on the wall cue, as the cue editor writes it.
  await page.evaluate(async () => {
    const { loadShows, updateShowCue } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find((s: { name: string }) => s.name === 'Two Desks Tidied');
    // The same cue the wait above saw, so the edit never reads one this tab has not heard of yet.
    const cue = show.cues.find((c: { label: string; stagedFrom?: unknown }) => c.label.startsWith('Answers:') && c.stagedFrom);
    const cards = cue.stagedFrom.fields[1];
    updateShowCue(show.id, cue.id, { values: { ...cue.values, [cards]: cue.values[cards].replace('Answer 1 from the desk | Ana', 'Answer 1, tidied | Ana') } });
    window.dispatchEvent(new Event('spx-data-changed'));
    await new Promise((r) => setTimeout(r));
  });
  await expect.poll(async () => (await cues()).wall).toContain('Answer 1, tidied | Ana');

  // Ben anonymised on another device: his card follows, Ana's keeps the tidied words.
  await elsewhere('update', await answerId('Answer 2 from the desk'), { anonymize: true });
  await expect.poll(async () => (await cues()).wall).toContain('Answer 1, tidied | Ana\nAnswer 2 from the desk | Anonymous');

  // Ben rejected on this page: his card goes, Ana's still keeps the tidied words.
  const panel = one.getByTestId('open-answers');
  await panel.getByTestId('open-answer').filter({ hasText: 'Answer 2 from the desk' }).getByTestId('answer-reject').click();
  await expect.poll(async () => (await cues()).wall).not.toContain('Answer 2 from the desk');
  expect((await cues()).wall).toContain('Answer 1, tidied | Ana');
  expect((await cues()).wall).not.toContain('Answer 1 from the desk');
});

test('a question cleared elsewhere empties its lower third and answer wall cues, with nothing pressed here (#3499)', async ({ page }) => {
  const { one, cues, elsewhere } = await twoDesksWall(page, 'Two Desks Clear');
  expect(await cues()).toEqual({ strip: expect.stringContaining('Answer 1 from the desk'), wall: expect.stringContaining('Answer 2 from the desk') });

  // Stopped and cleared on another device: its answers only go missing from this tab's reading.
  await elsewhere('stop', 'What should we ask next?');
  await elsewhere('clearResults', 'What should we ask next?');
  await expect.poll(async () => JSON.stringify(await cues())).not.toContain('from the desk');
  await expect(one.getByTestId('open-answers').getByTestId('open-answer')).toHaveCount(0);
});

test('a binding on the card\'s Question is refused once messages are prepared, and makes the card no destination before', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'House Q&A' });
  const showId = await productionFor(page, 'Bound');
  const rec = await record(page, showId);
  const question = fieldOf(rec, 'House Q&A', 'Question');
  const askedBy = fieldOf(rec, 'House Q&A', 'Asked by');
  const bind = (entries: { fieldId: string; path: string | null }[], bulk: boolean) =>
    page.evaluate(
      async ([id, list, many]) => {
        const shows = await __noacgImport('/src/model/shows.ts');
        const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
        if (many) shows.setFieldBindings(id, list.map((e) => ({ graphic: 'House Q&A', fieldId: e.fieldId, path: e.path ?? '' })));
        else for (const e of list) shows.setFieldBinding(id, 'House Q&A', e.fieldId, e.path);
        await commitDurableWrites();
      },
      [showId, entries, bulk] as const,
    );

  // BEFORE preparing: a bound Question makes the card no destination, so the cards are offered.
  await bind([{ fieldId: question, path: 'feed.question' }], false);
  const messages = await openWorkspace(page, 'audience');
  await paste(messages, 'Bound or not?');
  const row = messages.locator('.pd-aud-row').first();
  await row.getByTestId('audience-prepare').click();
  await expect(row.getByTestId('audience-no-destination')).toBeVisible();
  await row.getByTestId('audience-choose-cancel').click();

  // Unbound, it prepares; AFTER that, neither door binds the Question or the name: one at a
  // time, or in bulk (what "Bind all by title" and the Advanced rows write through).
  await bind([{ fieldId: question, path: null }], false);
  await prepare(row, 'House Q&A');
  await expect(messages.getByTestId('audience-note')).toContainText('✓ Cue');
  await settleDurableWrites(messages);
  await bind([{ fieldId: question, path: 'feed.question' }], false);
  await bind([{ fieldId: question, path: 'feed.question' }, { fieldId: askedBy, path: 'feed.name' }], true);
  expect((await record(page, showId)).bindings['House Q&A'] ?? {}).toEqual({});

  // The Data view says why, and offers the separate card that can follow data.
  const data = await openWorkspace(page, 'data');
  await data.getByTestId('data-advanced-toggle').click();
  const refused = data.getByTestId(`bind-refused-House Q&A-${question}`);
  await expect(refused).toContainText('Prepared messages use this field');
  await expect(data.getByTestId(`bind-House Q&A-${question}`)).toHaveAttribute('readonly', '');
  await data.getByTestId(`bind-separate-House Q&A-${question}`).click();
  await expect(data.getByTestId('bind-graphic-House Q&A (live data)')).toBeVisible();
});

// THE SAME RULE ACROSS TABS. Data and Messages open in their own tabs, and every model write is a
// read-modify-WHOLE-RECORD write from that tab's mirror (model/durableStore.ts). A tab that has
// not yet heard of the other tab's write used to check the rule against its old copy and write
// that copy back: a binding next to a prepared cue (CI run 39506957594 on the test above, 4 ms
// between the prepare landing and the bind). These hold one tab stale ON PURPOSE, by giving it a
// durable-writes channel that hears nothing, so the window is forced rather than hoped for. The
// read-back is from a fresh third tab, which sees only what the database holds.

/** A tab on `url` cut off from the other tabs' durable-write announcements, both ways. It re-reads
 *  the database only when it writes itself. */
async function staleTab(page: Page, url: string): Promise<Page> {
  const tab = await page.context().newPage();
  await tab.addInitScript(() => {
    const Real = window.BroadcastChannel;
    window.BroadcastChannel = class extends Real {
      constructor(name: string) {
        super(name === 'noacg-durable-writes' ? `${name}-deaf-${Math.random()}` : name);
      }
    };
  });
  await tab.goto(url);
  return tab;
}

/** What the database holds, read from a tab opened after every write. */
async function storedRecord(page: Page, showId: string) {
  const fresh = await page.context().newPage();
  await fresh.goto(page.url().split('#')[0] + '#/home');
  await awaitDurableReady(fresh);
  const rec = await record(fresh, showId);
  await fresh.close();
  return rec;
}

test('a tab that has not heard of a prepared message cannot bind its field', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'House Q&A' });
  const showId = await productionFor(page, 'Stale Data');
  const question = fieldOf(await record(page, showId), 'House Q&A', 'Question');
  await settleDurableWrites(page);
  const data = await staleTab(page, page.url());
  await expect(data.getByTestId('production-page')).toBeVisible();

  const messages = await openWorkspace(page, 'audience');
  await paste(messages, 'Prepared elsewhere');
  await prepare(messages.locator('.pd-aud-row').first(), 'House Q&A');
  await expect(messages.getByTestId('audience-note')).toContainText('✓ Cue');
  await settleDurableWrites(messages);

  // The stale tab still believes nothing is prepared, and binds the Question.
  expect((await record(data, showId)).cues.some((c) => c.stagedFrom)).toBe(false);
  await data.evaluate(async ([id, field]) => {
    const shows = await __noacgImport('/src/model/shows.ts');
    shows.setFieldBinding(id, 'House Q&A', field, 'feed.question');
    await new Promise((r) => setTimeout(r));
  }, [showId, question] as const);
  await settleDurableWrites(data);

  const stored = await storedRecord(page, showId);
  expect(stored.bindings['House Q&A'] ?? {}).toEqual({});
  expect(stored.cues.filter((c) => c.stagedFrom).map((c) => c.values[question])).toEqual(['Prepared elsewhere']);
  // And the stale tab now holds what the database holds.
  expect(await record(data, showId)).toEqual(stored);
});

test('a tab that has not heard of a binding cannot prepare a message onto it', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'House Q&A' });
  const showId = await productionFor(page, 'Stale Messages');
  const question = fieldOf(await record(page, showId), 'House Q&A', 'Question');
  await settleDurableWrites(page);
  const messages = await staleTab(page, `${page.url()}/audience`);
  await expect(messages.getByTestId('production-audience')).toBeVisible();
  await paste(messages, 'Should not land');

  await page.evaluate(async ([id, field]) => {
    const shows = await __noacgImport('/src/model/shows.ts');
    shows.setFieldBinding(id, 'House Q&A', field, 'feed.question');
    await new Promise((r) => setTimeout(r));
  }, [showId, question] as const);
  await settleDurableWrites(page);

  // The stale tab still offers the card, and the prepare is refused where it is written.
  await prepare(messages.locator('.pd-aud-row').first(), 'House Q&A');
  await expect(messages.getByTestId('audience-note')).toContainText('No cue was prepared');
  await expect(messages.locator('.pd-aud-row').first().getByTestId('audience-used')).toHaveCount(0);

  const stored = await storedRecord(page, showId);
  expect(stored.bindings['House Q&A']).toEqual({ [question]: 'feed.question' });
  expect(stored.cues.some((c) => c.stagedFrom)).toBe(false);
});

test('Fill from… in the cue editor pastes a message into the edited cue, and Interaction lists it as used', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'House Q&A' });
  const showId = await productionFor(page, 'Editor Door');
  const rec = await record(page, showId);
  const question = fieldOf(rec, 'House Q&A', 'Question');

  await page.locator('.pd-cue').first().click();
  await page.getByTestId('cue-fill-from').click();
  await page.getByTestId('cue-fill-name').fill('Rui');
  await page.getByTestId('cue-fill-body').fill('Straight from the cue editor');
  await page.getByTestId('cue-fill-paste').click();
  await expect(page.getByTestId(`cue-field-${question}`)).toHaveValue('Straight from the cue editor');

  const program = page.frameLocator('[data-testid="program-stage"] iframe');
  await page.getByTestId('verb-take').click();
  await expect(program.locator('body')).toContainText('Straight from the cue editor');
  await expect(program.locator('body')).toContainText('Rui');

  await settleDurableWrites(page);
  const messages = await openWorkspace(page, 'audience');
  await messages.getByTestId('audience-filter-all').click();
  const row = messages.locator('.pd-aud-row', { hasText: 'Straight from the cue editor' });
  await expect(row.getByTestId('audience-used')).toBeVisible();
  await expect(row.getByTestId('audience-provenance')).toHaveText('Pasted');
});

const MESSAGE_SHEET = 'https://docs.google.com/spreadsheets/d/1NoaCGMessageSheet00000000/edit#gid=0';
const HEAD = 'Name,Message,Source,Reference\n';

/** A stub message tab: the export answers with whatever `tab.csv` holds at the moment of the read. */
async function stubMessageSheet(page: Page, csv: string): Promise<{ csv: string; reads: number }> {
  const tab = { csv, reads: 0 };
  await page.context().route(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/[^/]+\/export/, async (route) => {
    tab.reads += 1;
    await route.fulfill({ status: 200, contentType: 'text/csv', headers: { 'access-control-allow-origin': '*' }, body: tab.csv });
  });
  return tab;
}

test('a message Sheet: rows arrive as candidates; a vanished row leaves an unused one and keeps a used one; Source and Reference stay off air', async ({ page }) => {
  // data-sources C3; audience-flow AC-8; sheet-data-flow AC-11. Identity is the row's cells, never
  // its place (scripts/sheet-messages.test.mjs pins the rules); this walks them on the page.
  test.setTimeout(100_000);
  // The Sheet is read every 5 s, by the page's clock.
  await page.clock.install();
  await bootstrapGraphic(page, { name: 'House Q&A' });
  const showId = await productionFor(page, 'Sheet Messages');
  const tab = await stubMessageSheet(
    page,
    `${HEAD}Ana,First from the Sheet,WhatsApp,+358 40 000 0001\nBo,Same words twice,,\nBo,Same words twice,,\nDee,Stays put,,\n`,
  );
  const messages = await openWorkspace(page, 'audience');
  await moreWaysIn(messages);
  await messages.getByTestId('chat-add-platform').selectOption('sheet');
  await messages.getByTestId('sheet-add-link').fill(MESSAGE_SHEET);
  await messages.getByTestId('chat-add-connect').click();
  await expect(messages.getByTestId('message-source-sheet')).toContainText('Sheet: Messages');

  // Four rows, four candidates: two identical rows are two.
  const rows = messages.locator('.pd-aud-row');
  await expect(rows).toHaveCount(4, { timeout: 20_000 });
  await expect(rows.filter({ hasText: 'Same words twice' })).toHaveCount(2);
  const ana = rows.filter({ hasText: 'First from the Sheet' });
  await expect(ana.getByTestId('audience-provenance')).toHaveText('Sheet: Messages · WhatsApp · +358 40 000 0001');

  // Prepared and taken: only Name and Message reach the graphic.
  await prepare(ana, 'House Q&A');
  await expect(messages.getByTestId('audience-note')).toContainText('✓ Cue “First from the Sheet”');
  // A second cue on the same card, from another row (sheet AC-11's two-cue refresh).
  await rows.filter({ hasText: 'Stays put' }).getByTestId('audience-prepare').click();
  await expect(messages.getByTestId('audience-note')).toContainText('✓ Cue “Stays put”');
  await settleDurableWrites(messages);
  const program = page.frameLocator('[data-testid="program-stage"] iframe');
  await page.locator('.pd-cue', { hasText: 'First from the Sheet' }).first().click();
  await page.getByTestId('verb-take').click();
  await expect(program.locator('body')).toContainText('First from the Sheet');
  await expect(program.locator('body')).toContainText('Ana');
  await expect(program.locator('body')).not.toContainText('WhatsApp');
  await expect(program.locator('body')).not.toContainText('+358');

  // The Sheet changes: Ana's row and one of Bo's go, Cy's arrives, Dee's moves, and the rest is
  // reordered.
  const readsBefore = tab.reads;
  tab.csv = `${HEAD}Cy,A new arrival,,\nDee,Stays put,,\nBo,Same words twice,,\n`;
  await messages.getByTestId('audience-filter-all').click();
  await letPass(messages, 5_000);
  await expect(rows.filter({ hasText: 'A new arrival' })).toHaveCount(1, { timeout: 15_000 });
  await expect(rows.filter({ hasText: 'Same words twice' })).toHaveCount(1);
  expect(tab.reads).toBeGreaterThan(readsBefore);
  // The used one stays, with its original and its cue, and says where its row went.
  await expect(ana.getByTestId('audience-used')).toBeVisible();
  await expect(ana.getByTestId('audience-withdrawn')).toHaveText('no longer in the Sheet');
  await expect(rows.filter({ hasText: 'Stays put' }).getByTestId('audience-withdrawn')).toHaveCount(0);
  await expect(rows).toHaveCount(4);
  await expect(program.locator('body')).toContainText('First from the Sheet');
  const rec = await record(messages, showId);
  const question = fieldOf(rec, 'House Q&A', 'Question');
  // Both prepared cues hold what was prepared: a refresh, a reorder and a delete rewrite neither.
  expect(rec.cues.filter((c) => c.stagedFrom).map((c) => c.values[question])).toEqual(['First from the Sheet', 'Stays put']);

  // The cue editor's door picks a Sheet message too, and names where it came from.
  await page.locator('.pd-cue', { hasText: 'First from the Sheet' }).first().click();
  await page.getByTestId('cue-fill-from').click();
  const pick = page.getByTestId('cue-fill-pick').filter({ hasText: 'A new arrival' });
  await expect(pick).toContainText('Sheet: Messages');

  // A reload keeps every candidate once, and the used one's mark.
  await page.keyboard.press('Escape');
  await messages.reload();
  await messages.getByTestId('audience-filter-all').click();
  await expect(rows).toHaveCount(4);
  await expect(rows.filter({ hasText: 'First from the Sheet' }).getByTestId('audience-withdrawn')).toBeVisible();
  const reads = tab.reads;
  await letPass(messages, 5_000);
  await expect.poll(() => tab.reads, { timeout: 15_000 }).toBeGreaterThan(reads);
  await expect(rows).toHaveCount(4);
});

// THE PHONE PAGE'S LOOK AND THE STUDIO'S QR CODE, on a blank page (interaction spec, phase 2).
//   AC-5: the studio's QR code (SVG and PNG) decodes to the short link, read from PIXELS by
//         e2e/_qr.ts as a phone camera would read it.
//   AC-6: the join surface shows the look's colours, font, logo, title and waiting text; a
//         low-contrast palette still meets WCAG AA; a broken logo shows no broken image; a failing
//         custom font falls back with the layout intact; a replaced or removed logo takes effect
//         on the next read.

const LINK = 'https://noacg.studio/j/friday-night-live';
const PHONE = { width: 390, height: 844 };

/** A blank page on the app's origin with join.html's own page colours, the join surface loaded. */
async function phonePage(page: Page): Promise<void> {
  await page.setViewportSize(PHONE);
  await page.route('**/join-surface-probe', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:#0b0b0d;color:#f4f4f5}</style><body><main id="join"></main></body>',
    }),
  );
  await page.goto('/join-surface-probe');
}

/**
 * Mount the surface over a client whose view the test sets (`window.__view`), and keep the handle
 * as `window.__join`. `round` picks what is live: none, an Open question or a Multiple choice one.
 */
async function mount(page: Page, view: Record<string, unknown>, round: 'none' | 'open' | 'choice' = 'none'): Promise<void> {
  await page.evaluate(
    async ({ view, round }) => {
      const { mountJoinSurface } = await __noacgImport('/src/audience/joinSurface.ts');
      const state =
        round === 'none'
          ? { open: false, mode: 'waiting', round: null, prompt: '' }
          : {
              open: true,
              mode: round === 'open' ? 'question' : 'poll',
              prompt: round === 'open' ? 'What should we ask the panel?' : 'Who wins tonight?',
              round: {
                id: 'r1', kind: round === 'open' ? 'open' : 'poll', question: '', revision: 1, openedAt: '', closedAt: null, correctOption: null,
                options: round === 'open' ? [] : ['The home side', 'The visitors', 'A draw after extra time'],
              },
            };
      const w = window as unknown as {
        __view: Record<string, unknown>;
        __join: { refresh(): void };
        __vote?: (round: string, option: number, revision: number) => Promise<{ ok: boolean; error: string | null }>;
      };
      w.__view = { productionName: 'Friday Night Live', state, mine: [], myVote: null, ...view };
      w.__join = mountJoinSurface(document.getElementById('join')!, {
        load: async () => w.__view as never,
        submit: async () => ({ ok: true, error: null }),
        // A test can stand its own server in (`window.__vote`); by default every vote counts.
        vote: async (round, option, revision) => (w.__vote ? w.__vote(round, option, revision) : { ok: true, error: null }),
      }, { poll: false });
    },
    { view, round },
  );
  await expect(page.locator('.nj-title')).toBeVisible();
}

/** A small PNG logo as a data URL, drawn in the page. */
const logoDataUrl = (page: Page, colour: string) =>
  page.evaluate((c) => {
    const canvas = document.createElement('canvas');
    canvas.width = 120;
    canvas.height = 40;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = c;
    ctx.fillRect(0, 0, 120, 40);
    return canvas.toDataURL('image/png');
  }, colour);

/** Every text and edge on the page with its contrast against what it sits on (WCAG 2). */
function contrastReport(page: Page) {
  return page.evaluate(() => {
    const parse = (v: string): number[] => (v.match(/[\d.]+/g) ?? []).map(Number);
    const over = (top: number[], under: number[]) => {
      const a = top.length > 3 ? top[3] : 1;
      return [0, 1, 2].map((i) => top[i] * a + under[i] * (1 - a));
    };
    const lum = (c: number[]) =>
      c.slice(0, 3).reduce((sum, v, i) => {
        const s = v / 255;
        const lin = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        return sum + lin * [0.2126, 0.7152, 0.0722][i];
      }, 0);
    const ratio = (a: number[], b: number[]) => {
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    /** The opaque colour behind an element: its ancestors' fills laid over the page. */
    const behind = (el: Element | null): number[] => {
      const chain: number[][] = [];
      for (let n = el; n && n instanceof HTMLElement; n = n.parentElement) {
        const bg = parse(getComputedStyle(n).backgroundColor);
        if (bg.length >= 3 && (bg.length === 3 || bg[3] > 0)) chain.push(bg);
      }
      let colour = [11, 11, 13];
      for (const layer of chain.reverse()) colour = over(layer, colour);
      return colour;
    };
    const out: { what: string; ratio: number; need: number }[] = [];
    const text = (selector: string) =>
      document.querySelectorAll(selector).forEach((el) => {
        if (!(el as HTMLElement).innerText.trim()) return;
        const style = getComputedStyle(el);
        if (Number(style.opacity) < 1) throw new Error(`${selector} is dimmed by opacity`);
        const own = parse(style.backgroundColor);
        const bg = own.length >= 3 && (own.length === 3 || own[3] > 0) ? behind(el) : behind(el.parentElement);
        const fg = over(parse(style.color), bg);
        out.push({ what: `text ${selector}`, ratio: ratio(fg, bg), need: 4.5 });
      });
    const edge = (selector: string) =>
      document.querySelectorAll(selector).forEach((el) => {
        const style = getComputedStyle(el);
        const bg = behind(el.parentElement);
        // A focused field draws its edge as the focus outline (its border goes transparent).
        const line = document.activeElement === el ? style.outlineColor : style.borderTopColor;
        out.push({ what: `edge ${selector}${document.activeElement === el ? ':focus' : ''}`, ratio: ratio(over(parse(line), bg), bg), need: 3 });
      });
    text('.nj-title');
    text('.nj-prompt');
    text('.nj-waiting');
    text('.nj-label');
    text('.nj-opt > span:last-child');
    text('.nj-key');
    text('.nj-send:not([disabled])');
    text('.nj-note');
    text('.nj-mine li');
    edge('.nj-card');
    edge('.nj-opt');
    edge('.nj-send:not([disabled])');
    edge('.nj input[type=text], .nj textarea');
    return out;
  });
}

test.describe('the phone page carries the production look (AC-6)', () => {
  test('colours, font, logo, title and waiting text appear', async ({ page }) => {
    await phonePage(page);
    const logo = await logoDataUrl(page, '#ff3366');
    await mount(page, {
      brand: {
        accent: '#ff3366', text: '#ffffff', panel: '#202040', font: '"Oswald", Arial, sans-serif',
        logo, title: 'Quiz Night', waiting: 'Back after the break',
      },
    });
    await expect(page.locator('.nj-title')).toHaveText('Quiz Night');
    await expect(page.locator('.nj-waiting')).toHaveText('Back after the break');
    const img = page.locator('img.nj-logo');
    await expect(img).toBeVisible();
    expect(await img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(120);
    const look = await page.evaluate(async () => {
      await document.fonts.ready;
      const root = document.getElementById('join')!;
      return {
        font: getComputedStyle(root).fontFamily,
        accent: root.style.getPropertyValue('--nj-accent'),
        text: getComputedStyle(document.querySelector('.nj-waiting')!).color,
        oswald: document.fonts.check('16px Oswald'),
      };
    });
    expect(look.font).toContain('Oswald');
    expect(look.oswald, 'the bundled face is loaded, not only named').toBe(true);
    expect(look.accent).toBe('rgb(255, 51, 102)');

    // The look's colours where they pass, so a branded page is the brand's, not a safe grey.
    await page.evaluate(() => {
      const w = window as unknown as { __view: { state: unknown }; __join: { refresh(): void } };
      w.__view.state = {
        open: true, mode: 'question', prompt: 'What should we ask the panel?',
        round: { id: 'r1', kind: 'open', question: '', options: [], revision: 1, openedAt: '', closedAt: null, correctOption: null },
      };
      w.__join.refresh();
    });
    await expect(page.locator('.nj-prompt')).toHaveText('What should we ask the panel?');
    expect(await page.locator('.nj-prompt').evaluate((el) => getComputedStyle(el).color)).toBe('rgb(255, 255, 255)');
    expect(await page.locator('.nj-card').first().evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(32, 32, 64)');
  });

  test('without a look or page settings, the page shows the production name and the default waiting text', async ({ page }) => {
    await phonePage(page);
    await mount(page, { brand: null });
    await expect(page.locator('.nj-title')).toHaveText('Friday Night Live');
    await expect(page.locator('.nj-waiting')).toHaveText(/^Not taking part right now/);
    await expect(page.locator('img')).toHaveCount(0);
  });

  test('a low-contrast palette still meets AA: dark on dark, light on light, a mid grey', async ({ page }) => {
    await phonePage(page);
    for (const [name, brand] of [
      ['dark on dark', { accent: '#1a1a1a', text: '#222222', panel: '#1c1c1c' }],
      ['light on light', { accent: '#ffff66', text: '#f0f0f0', panel: '#ffffff' }],
      ['a mid grey that passes nowhere', { accent: '#777777', text: '#6a6a6a', panel: 'rgba(120,120,120,.9)' }],
    ] as const) {
      for (const round of ['none', 'open', 'choice'] as const) {
        await page.evaluate(() => {
          (window as unknown as { __join?: { destroy(): void } }).__join?.destroy();
        });
        await mount(page, { brand: { ...brand, font: null, title: 'Low contrast', waiting: 'Waiting for the next question' }, mine: [{ id: 'm1', body: 'An earlier answer', createdAt: '' }] }, round);
        if (round === 'open') await page.locator('#nj-body').fill('A sentence to send');
        if (round === 'choice') {
          // A picked option, so the accent fill and its text are on the page too.
          await page.evaluate(() => {
            const w = window as unknown as { __view: { myVote: number }; __join: { refresh(): void } };
            w.__view.myVote = 1;
            w.__join.refresh();
          });
          await expect(page.locator('.nj-opt[aria-pressed=true]')).toHaveCount(1);
        }
        const report = await contrastReport(page);
        expect(report.length, `${round}: something was measured`).toBeGreaterThanOrEqual(3);
        const failing = report.filter((r) => r.ratio < r.need);
        expect(failing, `${name}, ${round}: every text 4.5:1 and every edge 3:1`).toEqual([]);
      }
    }
  });

  test('a broken logo URL shows the title and no broken image', async ({ page }) => {
    await phonePage(page);
    await page.route('**/broken-logo.png', (route) => route.fulfill({ status: 404, body: 'not here' }));
    // Never painted until it loads: watch every logo the page ever shows.
    await page.evaluate(() => {
      const w = window as unknown as { __shown: boolean };
      w.__shown = false;
      new MutationObserver(() => {
        const img = document.querySelector('img.nj-logo') as HTMLImageElement | null;
        if (img && getComputedStyle(img).visibility !== 'hidden') w.__shown = true;
      }).observe(document.body, { subtree: true, childList: true, attributes: true });
    });
    const url = new URL('/broken-logo.png', page.url()).href;
    await mount(page, { brand: { accent: null, text: null, panel: null, font: null, logo: url, title: 'Quiz Night' } });
    await expect(page.locator('img')).toHaveCount(0);
    await expect(page.locator('.nj-title')).toHaveText('Quiz Night');
    // A later read with the same URL does not try it again.
    await page.evaluate(() => (window as unknown as { __join: { refresh(): void } }).__join.refresh());
    await expect(page.locator('.nj-title')).toHaveText('Quiz Night');
    await expect(page.locator('img')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __shown: boolean }).__shown)).toBe(false);
  });

  test('a failing custom font falls back to the system font with the layout intact', async ({ page }) => {
    await phonePage(page);
    await page.route('**/missing-face.woff2', (route) => route.fulfill({ status: 404, body: '' }));
    const layout = async () =>
      page.evaluate(async () => {
        await document.fonts.ready;
        const root = document.documentElement;
        const boxes = [...document.querySelectorAll('.nj-title, .nj-prompt, .nj-opt, .nj-card')].map((el) => el.getBoundingClientRect());
        return {
          overflow: root.scrollWidth - root.clientWidth,
          outside: boxes.filter((b) => b.left < 0 || b.right > window.innerWidth).length,
          optionHeights: [...document.querySelectorAll('.nj-opt')].map((el) => el.getBoundingClientRect().height),
          face: document.fonts.check('16px "Missing Face"'),
        };
      });
    await page.addStyleTag({ content: '@font-face { font-family: "Missing Face"; src: url("/missing-face.woff2") format("woff2"); }' });
    await mount(page, { brand: { accent: null, text: null, panel: null, font: '"Missing Face", system-ui, sans-serif' } }, 'choice');
    await page.evaluate(() => document.fonts.load('16px "Missing Face"').catch(() => null));
    const missing = await layout();
    expect(missing.overflow, 'no sideways scroll').toBeLessThanOrEqual(0);
    expect(missing.outside, 'nothing past the screen edge').toBe(0);
    expect(Math.min(...missing.optionHeights), 'every option keeps its thumb size').toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => getComputedStyle(document.getElementById('join')!).fontFamily)).toContain('system-ui');
  });

  test('replacing and removing the logo take effect on the next read', async ({ page }) => {
    await phonePage(page);
    const first = await logoDataUrl(page, '#ff0000');
    const second = await logoDataUrl(page, '#0000ff');
    await mount(page, { brand: { accent: null, text: null, panel: null, font: null, logo: first } });
    const img = page.locator('img.nj-logo');
    await expect(img).toHaveAttribute('src', first);
    await expect(img).toBeVisible();
    const next = (logo: string | null) =>
      page.evaluate((l) => {
        const w = window as unknown as { __view: { brand: { logo: string | null } }; __join: { refresh(): void } };
        w.__view = { ...w.__view, brand: { ...w.__view.brand, logo: l } };
        w.__join.refresh();
      }, logo);
    await next(second);
    await expect(img).toHaveAttribute('src', second);
    await expect(img).toBeVisible();
    await next(null);
    await expect(page.locator('img')).toHaveCount(0);
    await expect(page.locator('.nj-title')).toHaveText('Friday Night Live');
  });
});

// Studio session, 2026-11-23: a vote has to be a deliberate act the viewer can see land, and no
// failure may leave the phone unable to vote again. Before the fix a client that threw (the
// lazily loaded library 404ing after a deploy) left every option greyed out with nothing said.
test('a tap only picks, Vote sends once and reads back, and a failed send leaves the phone able to vote', async ({ page }) => {
  await phonePage(page);
  await mount(page, {}, 'choice');
  await page.evaluate(() => {
    const w = window as unknown as {
      __view: { myVote: number | null };
      __sent: number[];
      __fail: boolean;
      __vote: (round: string, option: number) => Promise<{ ok: boolean; error: string | null }>;
    };
    w.__sent = [];
    w.__fail = true;
    w.__vote = async (_round, option) => {
      if (w.__fail) throw new Error('Failed to fetch dynamically imported module');
      w.__sent.push(option);
      w.__view.myVote = option; // what the server would read back
      return { ok: true, error: null };
    };
  });
  const options = page.locator('.nj-opt');
  const vote = page.locator('.nj-send');
  const sent = () => page.evaluate(() => (window as unknown as { __sent: number[] }).__sent);

  // Nothing picked: nothing to send.
  await expect(vote).toHaveText('Vote');
  await expect(vote).toBeDisabled();
  await options.nth(1).click();
  await expect(options.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(vote).toBeEnabled();
  expect(await sent(), 'a tap sends nothing').toEqual([]);

  // The send fails: the phone says so and can vote again.
  await vote.click();
  await expect(page.locator('.nj-note.bad')).toHaveText('Not sent. Check your connection and try again.');
  await expect(options.nth(0)).toBeEnabled();
  await expect(vote).toBeEnabled();
  await expect(page.getByTestId('nj-voted')).toHaveCount(0);

  // It goes through: one send, the read-back names the option, and Vote stands down.
  await page.evaluate(() => {
    (window as unknown as { __fail: boolean }).__fail = false;
  });
  await vote.click();
  await expect(page.locator('.nj-note')).toHaveText('Your vote is in. You can change it until voting closes.');
  await expect(page.getByTestId('nj-voted')).toHaveText('Your vote: B The visitors');
  await expect(vote).toHaveText('Change vote');
  await expect(vote).toBeDisabled();
  expect(await sent()).toEqual([1]);

  // Changing it is the same deliberate act.
  await options.nth(2).click();
  await expect(page.getByTestId('nj-voted')).toHaveText('Your vote: B The visitors');
  await vote.click();
  await expect(page.getByTestId('nj-voted')).toHaveText('Your vote: C A draw after extra time');
  expect(await sent()).toEqual([1, 2]);

  // A question that does not allow changing a vote (owner, 2026-11-23): the phone says so before
  // the vote is sent, and once it is in, offers no change.
  await page.evaluate(() => {
    const w = window as unknown as { __view: { state: { round: Record<string, unknown> }; myVote: number | null }; __join: { refresh(): void } };
    w.__view = { ...w.__view, myVote: null, state: { ...w.__view.state, round: { ...w.__view.state.round, id: 'r2', allowChange: false } } };
    w.__join.refresh();
  });
  await expect(page.getByTestId('nj-final')).toHaveText("Your vote can't be changed after you send it.");
  await expect(vote).toHaveText('Vote');
  await options.nth(0).click();
  await vote.click();
  await expect(page.locator('.nj-note')).toHaveText('Your vote is in.');
  await expect(page.getByTestId('nj-voted')).toHaveText('Your vote: A The home side');
  await expect(vote).toHaveCount(0);
  await expect(page.getByTestId('nj-final')).toHaveCount(0);
  await expect(options.nth(1)).toBeDisabled();
  expect(await sent()).toEqual([1, 2, 0]);
});

// Rehearsal of a show on weak phones (audience-question-types AC-7): the page is read again every few
// seconds, and neither a changed page nor a lost connection may take what a viewer is typing.
test('a viewer keeps typing while the page changes, and a phone that loses its connection keeps the question', async ({ page }) => {
  await phonePage(page);
  await mount(page, {}, 'open');
  const refresh = (change: Record<string, unknown>) =>
    page.evaluate((change) => {
      const w = window as unknown as { __view: Record<string, unknown> | null; __join: { refresh(): void } };
      w.__view = { ...w.__view, ...change };
      w.__join.refresh();
    }, change);
  const box = page.locator('#nj-body');
  await box.focus();
  await page.keyboard.type('Why do the ');
  await refresh({ brand: { title: 'Election night' } });
  await expect(page.locator('.nj-title')).toHaveText('Election night');
  await expect(box, 'the keyboard stays up').toBeFocused();
  await page.keyboard.type('trains stop?');
  await expect(box).toHaveValue('Why do the trains stop?');

  // Reads start to fail: the page keeps the question and the words, and only one that never loaded
  // shows the closed page.
  await page.evaluate(async () => {
    const { mountJoinSurface } = await __noacgImport('/src/audience/joinSurface.ts');
    const w = window as unknown as { __join: { refresh(): void } };
    Object.defineProperty(w, '__view', { get: () => { throw new Error('offline'); } });
    w.__join.refresh();
    const fresh = document.body.appendChild(document.createElement('main'));
    fresh.id = 'fresh';
    const taken = async () => ({ ok: true, error: null });
    mountJoinSurface(fresh, { load: async () => { throw new Error('offline'); }, submit: taken, vote: taken }, { poll: false });
  });
  await expect(page.locator('#fresh .nj-waiting')).toContainText('Not taking part right now.');
  await expect(page.locator('#join .nj-prompt')).toHaveText('What should we ask the panel?');
  await expect(page.locator('#join #nj-body')).toHaveValue('Why do the trains stop?');
});

test('the studio QR code decodes to the short link, as SVG and as PNG (AC-5)', async ({ page, browser }) => {
  const reader = await qrReader(browser);
  try {
    await phonePage(page);
    await page.setViewportSize({ width: 800, height: 800 });
    const png = await page.evaluate(async (link) => {
      const { qrSvg, qrPng } = await __noacgImport('/src/audience/joinQr.ts');
      const host = document.createElement('div');
      host.id = 'qr';
      host.style.cssText = 'width:400px;height:400px';
      host.innerHTML = qrSvg(link);
      (host.firstElementChild as SVGElement).style.cssText = 'width:100%;height:100%;display:block';
      document.body.prepend(host);
      const blob = await qrPng(link);
      const bytes = new Uint8Array(await blob!.arrayBuffer());
      let s = '';
      bytes.forEach((b) => (s += String.fromCharCode(b)));
      return btoa(s);
    }, LINK);
    expect(await reader.read(await page.locator('#qr').screenshot()), 'the SVG').toBe(LINK);
    expect(await reader.read(Buffer.from(png, 'base64')), 'the downloaded PNG').toBe(LINK);
  } finally {
    await reader.close();
  }
});

/** A saved design's name as a translation makes it: long, with a long compound word in it. */
const LONG_NAME = 'Yleisöäänestyksen tulokset ja osallistumismäärät lauantai-illan finaalilähetyksessä, kansainvälisenlaulukilpailunkatsojaäänestys';

/** Every button in an open picker fits inside its group and clips no text; `long` wraps. */
async function expectPickerFits(picker: Locator, long: Locator): Promise<void> {
  await expect(long).toBeVisible();
  const boxes = await picker.getByRole('button').evaluateAll((bs) =>
    bs.map((b) => {
      const own = b.getBoundingClientRect();
      const group = (b.closest('.pd-aud-choose-group') ?? b.parentElement!).getBoundingClientRect();
      return { text: b.textContent, spill: Math.max(b.scrollWidth - b.clientWidth, own.right - group.right, group.left - own.left), height: own.height };
    }),
  );
  for (const box of boxes) expect(box.spill, `"${box.text}" runs past its picker`).toBeLessThanOrEqual(1);
  const [one] = boxes.filter((b) => b.text === 'Cancel');
  expect((await long.boundingBox())!.height, 'the long name wraps onto more lines').toBeGreaterThan(one.height * 1.5);
}

// ── THE TEMPLATE LIBRARY'S AUDIENCE PILOT (docs/work-specs/svg-template-library/spec.md TL1, AC-4
// and AC-10). The downloadable Vote results and Message templates, imported unchanged and saved
// from one production, are offered by another production's pickers after its own graphics; a
// keyboard pick copies the design in (linked to the saved one) and stages one working cue on it,
// which Take airs with its data. ──
test('saved Vote results and Message templates are offered in their pickers and each pick stages one working cue (svg-template-library AC-4, AC-10)', async ({ page }) => {
  test.setTimeout(120_000);
  const template = (slug: string) => fileURLToPath(new URL(`../docs/tutorials/template-library/SVG/${slug}.svg`, import.meta.url));
  await page.goto('/app');
  await dropSvg(page, template('vote-results'));
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('poll');
  await intoProduction(page, 'Vote results', 'Template shelf');
  await page.goto('/app');
  await dropSvg(page, template('message'));
  await intoExistingProduction(page, 'Message', 'Template shelf');
  await settleDurableWrites(page);
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const showId = await productionFor(page, 'Pilot Night');
  // The same design saved again under a long translated name, for the picker's wrap check below.
  await page.evaluate(async (name) => {
    const { loadGraphics, createGraphic } = await __noacgImport('/src/model/library.ts');
    const doc = loadGraphics().find((g) => g.name === 'Vote results')!;
    const { error } = createGraphic(doc.template, { name });
    if (error) throw new Error(error);
  }, LONG_NAME);
  const audience = await openWorkspace(page, 'audience');
  const note = audience.getByTestId('audience-note');
  const program = (graphic: string) => page.frameLocator(`[data-testid="program-stage"] iframe[title="${graphic}"]`);
  const role = (name: string) => program('Vote results').locator(`[data-noacg-role~="${name}"]`);
  const pool = () =>
    audience.evaluate(async (id) => {
      const { loadShows } = await __noacgImport('/src/model/shows.ts');
      const { loadGraphics } = await __noacgImport('/src/model/library.ts');
      const show = loadShows().find((s) => s.id === id)!;
      const saved = Object.fromEntries(loadGraphics().map((g) => [g.id, g.name]));
      return show.graphics.map((g) => ({ name: g.name, savedAs: g.graphicId ? saved[g.graphicId] ?? null : null, cues: (show.cues ?? []).filter((c) => c.sourceId === g.id).map((c) => c.values) }));
    }, showId);

  // ── Vote results ──
  await addQuestion(audience, 'choice', 'Encore?', ['Yes', 'No']);
  await goLive(audience, 'Encore?');
  await audience.getByTestId('audience-simulate-votes').click();
  await expect(audience.getByTestId('audience-tally-0')).toHaveText('2', { timeout: 10_000 });
  await audience.getByTestId('audience-round-stage').click();
  const results = audience.getByTestId('result-choose');
  await expect(results.getByTestId('result-no-destination')).toBeVisible();
  // Saved designs before built-ins, every button with its own accessible name.
  expect(await results.locator('.pd-aud-choose-group').evaluateAll((gs) => gs.map((g) => g.getAttribute('data-testid')))).toEqual(['result-group-saved', 'result-group-built-in']);
  const names = await results.getByRole('button').evaluateAll((bs) => bs.map((b) => b.getAttribute('aria-label') ?? b.textContent));
  expect(new Set(names).size).toBe(names.length);
  // A long translated name wraps inside the picker (AC-10, #2719): no button is wider than its
  // group or clips its own text, and the long one takes more than one line.
  await expectPickerFits(results, results.getByRole('button', { name: `Results on ${LONG_NAME}, saved design` }));
  const saved = results.getByRole('button', { name: 'Results on Vote results, saved design' });
  await saved.focus();
  await audience.keyboard.press('Enter');
  await expect(note).toContainText('✓ Added a result cue on “Vote results”');
  await expect(audience.getByTestId('audience-round-stage')).toHaveText('Add results to rundown on Vote results');
  // Stopped, then staged again: the same one cue now says closed.
  await stopLive(audience, 'Encore?');
  await expect(note).toContainText('The result cue on “Vote results” now carries the final counts');
  await audience.getByTestId('audience-round-stage').click();
  await expect(note).toContainText('✓ The result cue on “Vote results” now carries the final 3 votes');
  await settleDurableWrites(audience);
  const copy = (await pool()).find((g) => g.savedAs === 'Vote results')!;
  expect(copy.cues, 'one cue on the copy, no blank seed beside it').toHaveLength(1);
  expect(Object.values(copy.cues[0])).toEqual(expect.arrayContaining(['Encore?', 'Yes | 2\nNo | 1', '3 votes · voting closed', 'closed']));

  // Take airs it: rows and count from the round, closed, then the result and the winner.
  await page.locator('.pd-cue', { hasText: 'Vote — Encore?' }).first().click();
  await page.getByTestId('verb-take').click();
  await expect(role('option/1')).toHaveText('Yes');
  await expect(role('option/2')).toHaveText('No');
  await expect(role('total')).toHaveText('3 votes · voting closed');
  await expect(role('badge')).not.toHaveClass(/imported-design-on/);
  await page.getByTestId('cue-action-result').click();
  await expect(role('percent/1')).toHaveText('66.7%');
  await page.getByTestId('cue-action-call').click();
  await expect(role('winner/1')).toHaveClass(/imported-design-on/);
  await page.getByTestId('verb-out').click();

  // ── Message ──
  await paste(audience, 'Is there an encore tonight?', 'Sam');
  const row = audience.locator('.pd-aud-row').first();
  await row.getByTestId('audience-prepare').click();
  const messages = row.getByTestId('audience-choose');
  // The Vote results copy is a vote board, never a message destination.
  await expect(messages.getByTestId('audience-choose-graphic')).toHaveCount(0);
  await expect(messages.getByTestId('audience-choose-saved')).toHaveText(['Message']);
  await messages.getByRole('button', { name: 'Prepare on Message, saved design' }).focus();
  await audience.keyboard.press('Enter');
  await expect(note).toContainText('✓ Cue “Is there an encore tonight?” is ready on Message');
  await settleDurableWrites(audience);
  const card = (await pool()).find((g) => g.savedAs === 'Message')!;
  expect(card.cues).toHaveLength(1);
  expect(Object.values(card.cues[0])).toEqual(expect.arrayContaining(['Is there an encore tonight?', 'Sam']));
  await page.locator('.pd-cue', { hasText: 'Is there an encore tonight?' }).first().click();
  await page.getByTestId('verb-take').click();
  await expect(program('Message').locator('text', { hasText: 'Is there an encore tonight?' })).toBeVisible();
  await expect(program('Message').locator('text', { hasText: 'Sam' })).toBeVisible();
});

// #2725: Stop rewrites the result cue to its final counts but airs nothing (R5). The board presses
// the operator makes next are what air them: each carries the cue's options, count line and
// status, so a closed vote never reads "voting open" beside its result and its winner.
test('after Stop, Close voting, Show result and Call the winner air the final count line (#2725)', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/app');
  await dropSvg(page, fileURLToPath(new URL('../docs/tutorials/template-library/SVG/vote-results.svg', import.meta.url)));
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('poll');
  await intoProduction(page, 'Vote results', 'Encore night');
  await settleDurableWrites(page);
  const audience = await openWorkspace(page, 'audience');
  const role = (name: string) => page.frameLocator('[data-testid="program-stage"] iframe[title="Vote results"]').locator(`[data-noacg-role~="${name}"]`);
  const cueValues = () => page.locator('[data-testid^="cue-field-"]').evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value));

  await addQuestion(audience, 'choice', 'Encore?', ['Yes', 'No']);
  await goLive(audience, 'Encore?');
  await audience.getByTestId('audience-simulate-votes').click();
  await expect(audience.getByTestId('audience-tally-0')).toHaveText('2', { timeout: 10_000 });
  await addResults(audience, 'Vote results');
  await settleDurableWrites(audience);
  await page.locator('.pd-cue', { hasText: 'Vote — Encore?' }).first().click();
  await page.getByTestId('verb-take').click();
  await expect(role('total')).toHaveText('3 votes · voting open');
  await expect(role('badge')).toHaveClass(/imported-design-on/);

  // More votes follow on air by themselves (#3423), and the figures still wait for Show result.
  await audience.getByTestId('audience-simulate-votes').click();
  await expect(audience.getByTestId('audience-tally-0')).toHaveText('4', { timeout: 10_000 });
  await expect(role('total')).toHaveText('6 votes · voting open', { timeout: 10_000 });
  await expect(role('percent/1')).not.toHaveClass(/imported-design-on/);
  await expect(role('badge')).toHaveClass(/imported-design-on/);
  // Then Stop: the cue holds the final counts, and the board's state is untouched.
  await stopLive(audience, 'Encore?');
  await expect(audience.getByTestId('audience-note')).toContainText('The result cue on “Vote results” now carries the final counts');
  await settleDurableWrites(audience);
  await expect.poll(cueValues, { timeout: 10_000 }).toContain('6 votes · voting closed');
  await expect(role('total')).toHaveText('6 votes · voting open');

  await page.getByTestId('cue-action-close').click();
  await expect(role('badge')).not.toHaveClass(/imported-design-on/);
  await expect(role('total')).toHaveText('6 votes · voting closed');
  await page.getByTestId('cue-action-result').click();
  await expect(role('percent/1')).toHaveText('66.7%');
  await expect(role('percent/1')).toHaveClass(/imported-design-on/);
  await expect(role('total')).toHaveText('6 votes · voting closed');
  await page.getByTestId('cue-action-call').click();
  await expect(role('winner/1')).toHaveClass(/imported-design-on/);
  await expect(role('winner/2')).not.toHaveClass(/imported-design-on/);
  await expect(role('total')).toHaveText('6 votes · voting closed');
});

test('a saved Word cloud template is offered in the Word cloud picker, and staging fills one cue whose words it draws (svg-template-library AC-4)', async ({ page }) => {
  test.setTimeout(120_000);
  // Imported unchanged and saved; a new production has no word cloud of its own.
  await page.goto('/app');
  await dropSvg(page, fileURLToPath(new URL('../docs/tutorials/template-library/SVG/word-cloud.svg', import.meta.url)));
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('wordcloud');
  await intoProduction(page, 'Word cloud', 'Template shelf');
  await settleDurableWrites(page);
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const showId = await productionFor(page, 'Pilot Night');
  const ws = await openWorkspace(page, 'audience');
  const note = ws.getByTestId('audience-note');

  await addQuestion(ws, 'word', 'Sum up tonight in one word');
  await goLive(ws, 'Sum up tonight in one word');
  await ws.getByTestId('word-simulate').click(); // Exciting, Tense, Exciting, Loud
  await expect(ws.getByTestId('word-text')).toHaveText(['Exciting', 'Loud', 'Tense']);

  // The saved design is offered before the built-in, each with its own name, and picked by keyboard.
  await ws.getByTestId('word-stage').click();
  const choose = ws.getByTestId('word-choose');
  expect(await choose.locator('.pd-aud-choose-group').evaluateAll((gs) => gs.map((g) => g.getAttribute('data-testid')))).toEqual(['word-group-saved', 'word-group-built-in']);
  await choose.getByRole('button', { name: /Word cloud.*saved design/ }).focus();
  await ws.keyboard.press('Enter');
  await expect(note).toContainText('✓ Added a word cloud cue on “Word cloud” with 3 words');

  // A second stage of the same round updates the one cue: no blank seed and no second cue.
  await ws.getByTestId('word-stage').click();
  await expect(note).toContainText('✓ Updated the word cloud cue on “Word cloud”');
  await settleDurableWrites(ws);
  const cues = await ws.evaluate(async (id) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find((s) => s.id === id)!;
    const copy = show.graphics.find((g) => g.name === 'Word cloud')!;
    return (show.cues ?? []).filter((c) => c.sourceId === copy.id).map((c) => Object.values(c.values));
  }, showId);
  expect(cues, 'one cue on the copy').toHaveLength(1);
  expect(cues[0]).toEqual(expect.arrayContaining(['Sum up tonight in one word', 'Exciting | 2\nLoud | 1\nTense | 1']));

  // Taken, the staged words fill the first slots, the most-sent largest; the other slots hide.
  await page.locator('.pd-cue', { hasText: 'Words:' }).first().click();
  await page.getByTestId('verb-take').click();
  const air = page.frameLocator('[data-testid="program-stage"] iframe[title="Word cloud"]');
  const slot = (n: number) => air.locator(`[data-noacg-role~="word/${n}"]`);
  await expect(slot(1)).toHaveText('Exciting');
  await expect(slot(2)).toHaveText('Loud');
  await expect(slot(3)).toHaveText('Tense');
  for (const n of [1, 2, 3]) await expect(slot(n)).toHaveClass(/imported-design-on/);
  for (const n of [4, 12]) await expect(slot(n)).not.toHaveClass(/imported-design-on/);
  await expect(air.locator('text', { hasText: 'Sum up tonight in one word' })).toBeVisible();
  const size = (n: number) => slot(n).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(await size(1), 'the most-sent word is drawn larger than the least-sent').toBeGreaterThan(await size(3));
});

test('the room votes: the Audience tab says how phones join, a phone votes, and the bars on air move (#785)', async ({ page, context }) => {
  // THE ROOM'S WHOLE PATH on one unpublished production, offline: the shipped practice board
  // imports as a vote, the Audience tab hands over the way in, a second page stands in for a phone,
  // and its vote reaches the bars the designer drew through a cue the operator takes.
  test.setTimeout(120_000);
  await page.goto('/app');
  await dropSvg(page, POLL_SVG);
  // The practice file IS a vote board: four named rows, each with its bar.
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('poll');
  await expect(page.getByTestId('map-svg-poll-count')).toHaveValue('4');
  for (const at of [0, 1, 2, 3]) {
    await expect(page.getByTestId(`map-svg-poll-bar-${at}`).locator('option:checked')).toHaveText(`Bar ${at + 1}`);
  }
  await intoProduction(page, 'Room vote', 'Town hall');
  await settleDurableWrites(page);
  const showId = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return loadShows().find((s) => s.name === 'Town hall')!.id;
  });

  // The Audience tab says how the room gets in before anything is published.
  const audience = await openWorkspace(page, 'audience');
  const join = audience.getByTestId('interaction-join');
  await expect(join.getByTestId('join-unpublished')).toContainText('Phones can join once this production is published.');
  const rehearse = join.getByTestId('join-rehearse');
  await expect(rehearse).toHaveAttribute('href', `/join?rehearse=${showId}`);

  const question = 'Which story should lead?';
  await addQuestion(audience, 'choice', question, ['Local transport', 'Housing costs', 'Weekend weather', 'Culture guide']);
  await goLive(audience, question);

  // A phone opens the link the tab offers. Its heading is the question, not a generic prompt.
  const phone = await context.newPage();
  await phone.setViewportSize(PHONE);
  await phone.goto((await rehearse.getAttribute('href'))!);
  await expect(phone.locator('#join .nj-prompt')).toHaveText(question);
  await expect(phone.locator('#join .nj-opt')).toHaveCount(4);
  await phone.locator('#join .nj-opt').nth(1).click();
  await phone.locator('#join .nj-send').click();
  await expect(phone.getByTestId('nj-voted')).toHaveText('Your vote: B Housing costs');
  await expect(audience.getByTestId('audience-tally-1')).toHaveText('1', { timeout: 10_000 });

  // The count reaches air only through a cue the operator takes.
  await addResults(audience, 'Room vote');
  await settleDurableWrites(audience);
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });
  await page.locator('.pd-cue', { hasText: `Vote — ${question}` }).first().click();
  await page.getByTestId('verb-take').click();
  const air = page.frameLocator('[data-testid="program-stage"] iframe[title="Room vote"]');
  const bar = (n: number) => async () => Math.round(Number(await air.locator(`[data-noacg-role~="bar/${n}"]`).getAttribute('width')));
  await expect(air.locator('[data-noacg-role~="question"]')).toHaveText(question);
  await expect(air.locator('[data-noacg-role~="option/2"]')).toHaveText('Housing costs');
  // One vote of one: the drawn full length is 100%.
  await expect.poll(bar(2), { timeout: 10_000 }).toBe(560);
  await expect.poll(bar(1)).toBe(0);

  // The phone changes its mind; the next staging and Update move the bars on air.
  await phone.locator('#join .nj-opt').nth(0).click();
  await phone.locator('#join .nj-send').click();
  await expect(phone.getByTestId('nj-voted')).toHaveText('Your vote: A Local transport');
  await expect(audience.getByTestId('audience-tally-0')).toHaveText('1', { timeout: 10_000 });
  await addResults(audience, 'Room vote');
  await settleDurableWrites(audience);
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });
  await page.locator('.pd-cue', { hasText: `Vote — ${question}` }).first().click();
  await page.getByTestId('verb-take').click();
  await expect.poll(bar(1), { timeout: 10_000 }).toBe(560);
  await expect.poll(bar(2)).toBe(0);
});

test('a vote reads real data: its Options field bound to the production data moves the bars, with no audience round (#785)', async ({ page }) => {
  // Another system (the data API, a Sheet, or the Data tab by hand) can drive a vote board: its
  // Options field takes one "Label | count" line per option, and a list in the tree joins into
  // exactly that. A bound field overlays the cue on Take and follows the tree on air.
  test.setTimeout(120_000);
  await page.goto('/app');
  await dropSvg(page, POLL_SVG);
  await expect(page.getByTestId('map-svg-behaviour-kind')).toHaveValue('poll');
  await intoProduction(page, 'Data vote', 'Results desk');
  await settleDurableWrites(page);
  const options = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find((s) => s.name === 'Results desk')!;
    return show.graphics.find((g) => g.name === 'Data vote')!.template.fields!.find((f) => f.title === 'Options')!.field;
  });

  const data = await openWorkspace(page, 'data');
  if (!(await data.getByTestId('data-advanced').evaluate((d) => (d as HTMLDetailsElement).open))) await data.getByTestId('data-advanced-toggle').click();
  await data.getByTestId('data-new-path').fill('poll.options');
  await data.getByTestId('data-new-value').fill('["Trains | 3", "Rents | 1"]');
  await data.getByTestId('data-add').click();
  await expect(data.getByTestId('data-row-poll.options')).toBeVisible();
  await data.getByTestId(`bind-Data vote-${options}`).fill('poll.options');
  await expect(data.getByTestId(`bind-value-Data vote-${options}`)).toContainText('Trains | 3');
  await settleDurableWrites(data);

  await page.getByTestId('verb-take').click();
  const air = page.frameLocator('[data-testid="program-stage"] iframe[title="Data vote"]');
  const bar = (n: number) => async () => Math.round(Number(await air.locator(`[data-noacg-role~="bar/${n}"]`).getAttribute('width')));
  await expect(air.locator('[data-noacg-role~="option/1"]')).toHaveText('Trains');
  await expect.poll(bar(1), { timeout: 10_000 }).toBe(420);
  await expect.poll(bar(2)).toBe(140);

  // The data moves; the bars on air follow without another Take.
  await data.getByTestId('data-value-poll.options').fill('Trains | 1\nRents | 3');
  await data.getByTestId('data-value-poll.options').blur();
  await expect.poll(bar(1), { timeout: 10_000 }).toBe(140);
  await expect.poll(bar(2)).toBe(420);
});

test('a phone question reaches phones only once approved, takes one upvote per phone, airs with its count, and leaves phones and every cue when hidden (audience-question-types AC-5, AC-6)', async ({ page, context }, info) => {
  await bootstrapGraphic(page, { name: 'House Q&A' });
  const showId = await productionFor(page, 'Ask Night');
  const ws = await openWorkspace(page, 'audience');
  const row = await addQuestion(ws, 'qa', 'What should we ask the minister?');
  await expect(row).toContainText('Q&A');
  await row.click();
  const panel = ws.getByTestId('qa-questions');
  /** The values of every cue in the rundown, as stored. */
  const held = () =>
    ws.evaluate(async () => {
      const { loadShows } = await __noacgImport('/src/model/shows.ts');
      return JSON.stringify((loadShows()[0].cues ?? []).map((c) => c.values));
    });
  const note = ws.getByTestId('audience-note');

  // Both graphics are prepared before anyone asked, and hold none of their own samples.
  await panel.getByTestId('answers-strip-stage').click();
  await panel.getByTestId('question-choose-board').filter({ hasText: 'Audience Question Lower' }).click();
  await expect(note).toContainText('Audience Question Lower');
  await expect(panel.getByTestId('answers-strip-stage')).toContainText('on Audience Question Lower');
  await panel.getByTestId('qa-board-stage').click();
  await panel.getByTestId('questions-choose-board').filter({ hasText: 'Top Questions Full' }).click();
  await expect(note).toContainText('has no questions yet');
  expect(await held()).not.toMatch(/second season|top of the show/);
  await goLive(ws, 'What should we ask the minister?');
  await row.click();

  // Ana's phone asks. Ben's phone is another device in the same rehearsal room.
  const ana = await context.newPage();
  await ana.setViewportSize({ width: 390, height: 844 });
  await ana.goto(`/join?rehearse=${showId}`);
  await expect(ana.locator('#join .nj-prompt')).toHaveText('What should we ask the minister?');
  for (const body of ['Why are trains late?', 'What about schools?', 'Spam nobody should see']) {
    await ana.locator('#nj-body').fill(body);
    await ana.locator('#join .nj-send').click();
    await expect(ana.locator('#join .nj-mine')).toContainText(body);
  }
  /** What Ben's phone is handed, and an upvote from it: true when it counted. */
  const ben = (upvote?: string) =>
    ws.evaluate(async ({ showId, upvote }) => {
      const { localAudienceFor, LOCAL_ROOM_KEY } = await __noacgImport('/src/audience/localAudience.ts');
      const room = localAudienceFor(showId, 'Ask Night');
      const asked = async () => (await room.joinView('phone-ben-0001')).state.questions ?? [];
      const target = upvote ? (await asked()).find((q: { body: string }) => q.body === upvote) : null;
      const counted = target ? (await room.upvote('phone-ben-0001', target.id)).ok : null;
      if (counted) window.dispatchEvent(new StorageEvent('storage', { key: LOCAL_ROOM_KEY }));
      return { sees: (await asked()).map((q: { body: string }) => q.body), counted };
    }, { showId, upvote });

  // Waiting: under the question in Messages and on its panel, on no other phone.
  const waiting = (body: string) => panel.getByTestId('qa-waiting').filter({ hasText: body });
  await expect(panel.getByTestId('qa-waiting')).toHaveCount(3);
  await expect(ws.locator('[data-testid^="audience-row-"]')).toHaveCount(3);
  expect((await ben()).sees).toEqual([]);
  await expect(ana.getByTestId('nj-questions').getByRole('listitem')).toHaveCount(0);

  await waiting('Spam nobody').getByTestId('qa-reject').click();
  await waiting('trains').getByTestId('qa-approve').click();
  await expect(panel.getByTestId('qa-approved')).toHaveCount(1);
  expect((await ben()).sees).toEqual(['Why are trains late?']);
  await waiting('schools').getByTestId('qa-approve').click();
  await expect(panel.getByTestId('qa-approved')).toHaveCount(2);
  const asked = ana.getByTestId('nj-questions');
  await expect(asked.getByRole('listitem')).toHaveCount(2);
  await expect(asked).not.toContainText('Spam');

  // Rewording an approved question reaches phones when the operator leaves the box, never half typed.
  await ws.getByTestId('audience-filter-all').click();
  const trains = ws.locator('[data-testid^="audience-row-"]', { hasText: 'trains' }).getByTestId('audience-edit-body');
  await trains.fill('Why are trai');
  await expect(trains).toHaveValue('Why are trai');
  expect((await ben()).sees).toEqual(['Why are trains late?', 'What about schools?']);
  await trains.fill('Why are the trains late?');
  await trains.blur();
  await expect.poll(async () => (await ben()).sees).toEqual(['Why are the trains late?', 'What about schools?']);
  // Closing the tab with the box still held saves it too.
  await trains.fill('Why are trains late?');
  await ws.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await expect.poll(async () => (await ben()).sees).toEqual(['Why are trains late?', 'What about schools?']);
  // The tab goes on being used below, so it is shown again.
  await ws.evaluate(() => window.dispatchEvent(new Event('pageshow')));

  // One upvote per phone per question, and the result follows the upvotes.
  const approved = panel.getByTestId('qa-question-body');
  await expect(panel.getByTestId('qa-approved').getByTestId('qa-question-body')).toHaveText(['Why are trains late?', 'What about schools?']);
  const schools = asked.getByRole('listitem').filter({ hasText: 'schools' }).getByRole('button');
  await schools.click();
  await expect(schools).toBeDisabled();
  expect((await ben('What about schools?')).counted).toBe(true);
  expect((await ben('What about schools?')).counted).toBe(false);
  await expect(approved).toHaveText(['What about schools?', 'Why are trains late?']);
  await expect(panel.getByTestId('qa-count')).toHaveText(['▲ 2', '▲ 0']);
  await panel.screenshot({ path: info.outputPath('qa-panel.png') });
  await ana.screenshot({ path: info.outputPath('qa-phone.png'), fullPage: true });

  // Upvotes off: phones lose the button and keep the questions; the operator orders them.
  // The box follows the phones' room, so it moves once the switch has reached it.
  await panel.getByTestId('qa-upvotes').click();
  await expect(panel.getByTestId('qa-upvotes')).not.toBeChecked();
  await expect(asked.getByRole('button')).toHaveCount(0);
  await expect(asked.getByRole('listitem')).toHaveCount(2);
  await expect(approved).toHaveText(['Why are trains late?', 'What about schools?']);
  await panel.getByTestId('qa-approved').filter({ hasText: 'schools' }).getByTestId('qa-up').click();
  await expect(approved).toHaveText(['What about schools?', 'Why are trains late?']);
  await panel.screenshot({ path: info.outputPath('qa-panel-ordered.png') });
  await panel.getByTestId('qa-upvotes').click();
  await expect(panel.getByTestId('qa-upvotes')).toBeChecked();
  await expect(asked.getByRole('button')).toHaveCount(2);

  // The board airs the approved questions, most upvoted first.
  await panel.getByTestId('qa-board-stage').click();
  await expect(note).toContainText('holds 2 questions');
  // A question reworded in Messages is reworded on the board's cue.
  await trains.fill('Why are all trains late?');
  await trains.blur();
  await expect.poll(held).toContain('"Why are all trains late?"');
  await trains.fill('Why are trains late?');
  await trains.blur();
  await expect.poll(held).not.toContain('all trains');
  await settleDurableWrites(ws);
  await page.locator('.pd-cue').filter({ hasText: 'Top questions' }).click();
  await page.getByTestId('verb-take').click();
  const board = page.frameLocator('[data-testid="program-stage"] iframe[title="Top Questions Full"]');
  await expect(board.locator('.audience-top:not(.audience-top-empty)')).toHaveText([/What about schools\?\s*2/, /Why are trains late\?\s*0/]);
  await expect(board.locator('body')).not.toContainText('Spam');
  await page.getByTestId('verb-out').click();

  // The lower third takes the one picked, then steps to the next in the same order.
  await panel.getByTestId('qa-approved').filter({ hasText: 'schools' }).getByTestId('qa-show').click();
  await expect(panel.getByTestId('answers-strip-at')).toHaveText('1 of 2');
  await settleDurableWrites(ws);
  await page.locator('.pd-cue').filter({ hasText: 'Question:' }).click();
  await page.getByTestId('verb-take').click();
  const lower = page.frameLocator('[data-testid="program-stage"] iframe[title="Audience Question Lower"]');
  await expect(lower.locator('.audience-said')).toContainText('What about schools?');
  await expect(lower.locator('.audience-votes')).toHaveText('2');
  await panel.getByTestId('answers-strip-next').click();
  await expect(panel.getByTestId('answers-strip-at')).toHaveText('2 of 2');
  await expect.poll(held).toContain('"Why are trains late?"');
  await settleDurableWrites(ws);
  await page.getByTestId('verb-update').click();
  await expect(lower.locator('.audience-said')).toContainText('Why are trains late?');
  await panel.screenshot({ path: info.outputPath('qa-panel-on-air.png') });
  await panel.getByTestId('answers-strip-prev').click();
  await expect(panel.getByTestId('answers-strip-at')).toHaveText('1 of 2');
  await page.getByTestId('verb-out').click();
  await settleDurableWrites(ws);

  // On air through a cue the operator made and took; the rejected one never gets there.
  await prepare(ws.locator('[data-testid^="audience-row-"]', { hasText: 'schools' }), 'House Q&A');
  // The cue is in the rundown before a row is picked.
  await expect(ws.getByTestId('audience-note')).toContainText('is ready on House Q&A');
  await settleDurableWrites(ws);
  const program = page.frameLocator('[data-testid="program-stage"] iframe[title="House Q&A"]');
  await expect(page.getByTestId('live-cue-chip')).toContainText('nothing on air');
  // The Playout page hears of the new cue from the other tab: "last" is it only once it is listed.
  await expect(page.locator('.pd-cue')).toHaveCount(4);
  await page.locator('.pd-cue').last().click();
  await page.getByTestId('verb-take').click();
  await expect(program.locator('body')).toContainText('What about schools?');
  await expect(program.locator('body')).not.toContainText('Spam');

  // A copy of the cue holds the same words, so it is emptied with it.
  await page.evaluate(async () => {
    const { copyClip } = await __noacgImport('/src/model/cueClipboard.ts');
    const { loadShows, pasteInRundown } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows()[0];
    // The last cue, the one on air.
    const id = (show.cues ?? []).filter((c) => c.stagedFrom).pop()!.id;
    pasteInRundown(show.id, copyClip(show, [id])!, { after: id });
  });

  // Hidden: off every phone and out of the cue at once; off air on Update.
  await panel.getByTestId('qa-approved').filter({ hasText: 'schools' }).getByTestId('qa-hide').click();
  await expect(ws.getByTestId('audience-note')).toContainText('press Update to take it off air too');
  await expect(asked.getByRole('listitem')).toHaveCount(1);
  await expect(asked).not.toContainText('schools');
  expect((await ben()).sees).toEqual(['Why are trains late?']);
  await expect(approved).toHaveText(['Why are trains late?']);
  await expect.poll(held).not.toContain('What about schools?');
  await expect(program.locator('body')).toContainText('What about schools?');
  await settleDurableWrites(ws);
  // The one on air is above its copy, which came last.
  await page.locator('.pd-cue').nth(-2).click();
  await page.getByTestId('verb-update').click();
  await expect(program.locator('body')).not.toContainText('What about schools?');

  // The question is deleted from the list. A message of it, rejected later, still leaves the board.
  expect(await held()).toContain('Why are trains late?');
  await row.getByTestId('question-more').click();
  await ws.getByTestId('question-delete').click();
  await expect(panel).toHaveCount(0);
  await ws.getByTestId('message-question-filter').selectOption('earlier');
  await ws.locator('[data-testid^="audience-row-"]', { hasText: 'trains' }).getByTestId('audience-reject').click();
  await expect.poll(held).not.toContain('Why are trains late?');

  // Clear results takes its questions off every cue, a copy of the board included.
  const next = await addQuestion(ws, 'qa', 'And the mayor?');
  await goLive(ws, 'And the mayor?');
  await paste(ws, 'Who pays for the bridge?', 'Cy');
  await next.click();
  await waiting('bridge').getByTestId('qa-approve').click();
  await expect(panel.getByTestId('qa-approved')).toHaveCount(1);
  await panel.getByTestId('qa-board-stage').click();
  await expect(note).toContainText('holds 1 question');
  await settleDurableWrites(ws);
  await ws.evaluate(async () => {
    const { copyClip } = await __noacgImport('/src/model/cueClipboard.ts');
    const { loadShows, pasteInRundown } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows()[0];
    const id = (show.cues ?? []).find((c) => JSON.stringify(c.values).includes('bridge'))!.id;
    pasteInRundown(show.id, copyClip(show, [id])!, { after: id });
  });
  await expect.poll(async () => (await held()).split('Who pays for the bridge?').length - 1).toBe(2);
  await stopLive(ws, 'And the mayor?');
  await next.getByTestId('question-more').click();
  await ws.getByTestId('question-clear').click();
  await ws.getByTestId('question-clear').click();
  await expect.poll(held).not.toContain('Who pays for the bridge?');
});
