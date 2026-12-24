import { expect, type Locator, type Page } from '@playwright/test';

// THE INTERACTION TAB's question list and its folded "More ways in", the way an operator reaches
// them (docs/work-specs/interaction/spec.md, "Screens"). Shared by the journeys that put a question
// live: the audience walk, chat intake, an imported vote board and the configured live walk.

/** A question's row in the list, by its exact text. */
export function questionRow(ws: Page, text: string): Locator {
  return ws.locator('.pd-aud-q').filter({ has: ws.getByTestId('question-row-text').getByText(text, { exact: true }) });
}

/** Write a question through "+ Question": the type first, then the words. */
export async function addQuestion(ws: Page, type: 'open' | 'choice' | 'word' | 'qa', text: string, options: string[] = []): Promise<Locator> {
  await ws.getByTestId('question-add').click();
  await ws.getByTestId(`question-type-${type}`).click();
  await ws.getByTestId('question-text').fill(text);
  if (type === 'choice') await fillOptions(ws, options);
  await ws.getByTestId('question-save').click();
  const row = questionRow(ws, text);
  await expect(row).toHaveCount(1);
  return row;
}

/** Write a Rating through "+ Question" (audience-question-types AC-1): its scale and end labels,
 *  checked on the composer's phone preview before it is saved. */
export async function addRating(ws: Page, text: string, scale = 5, low = '', high = ''): Promise<Locator> {
  await ws.getByTestId('question-add').click();
  await ws.getByTestId('question-type-rating').click();
  await ws.getByTestId('question-text').fill(text);
  await ws.getByTestId('question-scale-size').selectOption(String(scale));
  if (low) await ws.getByTestId('question-scale-low').fill(low);
  if (high) await ws.getByTestId('question-scale-high').fill(high);
  await expect(ws.getByTestId('question-preview').getByTestId('nj-scale').locator('.nj-opt')).toHaveCount(scale);
  await ws.getByTestId('question-save').click();
  const row = questionRow(ws, text);
  await expect(row).toHaveCount(1);
  return row;
}

/** Write a vote's options in the open composer, one row each: rows are added as needed and any
 *  left over are emptied, which saving drops. */
export async function fillOptions(ws: Page, options: string[]): Promise<void> {
  const fields = ws.getByTestId('question-options').getByTestId('question-option');
  while ((await fields.count()) < options.length) await ws.getByTestId('question-option-add').click();
  const count = await fields.count();
  for (let at = 0; at < count; at++) await fields.nth(at).fill(options[at] ?? '');
}

/** Put a question live on phones and wait for the mark. */
export async function goLive(ws: Page, text: string): Promise<void> {
  const row = questionRow(ws, text);
  await row.getByTestId('question-go-live').click();
  await expect(row.getByTestId('question-live')).toBeVisible();
}

/** Stop the live question. */
export async function stopLive(ws: Page, text: string): Promise<void> {
  const row = questionRow(ws, text);
  await row.getByTestId('question-stop').click();
  await expect(row.getByTestId('question-live')).toHaveCount(0);
}

/** Open the folded "More ways in": the chat sources, the message Sheet and Simulate. */
export async function moreWaysIn(ws: Page): Promise<void> {
  const more = ws.getByTestId('interaction-more');
  if (!(await more.evaluate((el) => (el as HTMLDetailsElement).open))) await more.locator('summary').click();
}

/** Rehearsal arrivals, as the local provider simulates them. */
export async function simulateArrivals(ws: Page): Promise<void> {
  await moreWaysIn(ws);
  await ws.getByTestId('audience-simulate').click();
}

/** "Add results to rundown" (interaction AC-9): press it, and on the first press pick where results
 *  go among the production's result graphics (`graphic`, by name). It waits for a note that names a
 *  result cue, so an earlier ✓ (Go live's) never passes for one. */
export async function addResults(ws: Page, graphic: string): Promise<void> {
  const note = ws.getByTestId('audience-note');
  const staged = note.filter({ hasText: /✓.*result cue/ });
  await ws.getByTestId('audience-round-stage').click();
  const choose = ws.getByTestId('result-choose-graphic').filter({ hasText: graphic });
  await expect(choose.or(staged).first()).toBeVisible();
  if (await choose.isVisible()) await choose.click();
  await expect(staged).toBeVisible();
}
