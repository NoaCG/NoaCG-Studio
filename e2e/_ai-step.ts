import { expect, type Page } from '@playwright/test';

/**
 * Take the Create with AI step's one secondary button into the NoaCG agent (the built-in
 * generator). The step opens on the user's own coding agent route ALONE
 * (`wizard/open-create-step-user-own-coding`): the format picker, viewing controls, drop zone,
 * composer and settings sheet all mount only after this choice, so every spec driving the
 * generator makes it once, right after pressing the Entry card.
 */
export async function chooseNoacgAgent(page: Page): Promise<void> {
  await page.getByTestId('ai-noacg-choose').click();
  await expect(page.getByTestId('ai-builtin')).toBeVisible();
}

/**
 * Open the one line that holds the project format and the legibility settings back (#3162). The
 * description box is the step's first control; these wait behind `ai-setup-line`, which reads
 * back the values a generation will use.
 */
export async function openAiSetup(page: Page): Promise<void> {
  const line = page.getByTestId('ai-setup-line');
  if ((await line.getAttribute('aria-expanded')) !== 'true') await line.click();
  await expect(page.getByTestId('ai-format-resolution')).toBeVisible();
}

/** The tag of the first control after the NoaCG agent's section head, whose own ⓘ is part of the heading. */
export async function firstControlAfterHead(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const head = document.querySelector('[data-testid="ai-builtin"]')!;
    const controls = [...document.querySelectorAll('.wz-step :is(button, input, select, textarea, [role="button"])')];
    return controls.find((el) => !head.contains(el) && head.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)?.tagName.toLowerCase() ?? null;
  });
}
