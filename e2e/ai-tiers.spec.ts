// covers: src/ai/**, src/components/wizard/ai/**, api/{ai/**,_lib/ai*{,/**}}
//
// The shared provider/model/key surface. The tier door is where its WORDING is pinned - the
// one defect class (a mislabelled tier, a transport offered as a choice) that builds green.
// covers: src/components/AiProviderSettings.tsx
// The coding-agent card maps the shared per-agent steps and shows the same paste-in prompt.
// covers: src/docs/agentRoutes.ts, scripts/agent-prompt.mjs, src/styles/wizard-describe.css

import { test, expect, type Page } from '@playwright/test';
import { chooseNoacgAgent } from './_ai-step';
import { AGENT_PROMPT } from '../scripts/agent-prompt.mjs';

// THE CREATE-WITH-AI DOOR: one hosted route, plus the secondary switch to the user's own
// account. There is no tier or model choice on the hosted route.
//
// Every assertion here is about WORDING and WHICH OPTIONS EXIST, which is exactly the class of
// defect no other gate can see: the shipped build called a bring-your-own-key mode "Custom
// provider", offered NoaCG's own transport as if picking it were a product decision, and
// described a Pro pipeline that had been retired weeks earlier. The app built, linted and
// passed its suite through all three.
//
// The model listing is stubbed at the network level, so this spec needs no key and spends
// nothing while still exercising the real row rendering.

const OPENAI_MODELS = {
  provider: 'openai',
  syncedAt: '2026-08-14T00:00:00.000Z',
  models: [
    {
      provider: 'openai',
      id: 'gpt-5.6-luna',
      name: 'gpt-5.6-luna',
      description: '',
      contextLength: 400_000,
      maxOutputTokens: 128_000,
      inputPerMillion: 1.25,
      outputPerMillion: 10,
      inputModalities: ['text'],
      supportsStructuredOutput: true,
      supportsTools: true,
      supportsSeed: false,
      free: false,
      openWeight: false,
      available: true,
      createdAt: null,
      revision: null,
      source: 'openai-api',
      paidBy: 'user',
    },
  ],
};

const CONFIG = {
  keyStorageAvailable: true,
  providers: ['anthropic', 'openai', 'google', 'vercel', 'huggingface'].map((id) => ({
    id,
    userKey: id === 'openai',
    managedKey: false,
    available: id === 'openai',
    requiresSignIn: false,
  })),
};

async function openAiSettings(page: Page) {
  await page.route('**/api/ai/config', (route) => route.fulfill({ json: CONFIG }));
  await page.route('**/api/ai/models**', (route) => route.fulfill({ json: OPENAI_MODELS }));
  // The hosted route is off, so the user's own account is forced on - and the panel OPENS
  // ITSELF, which is why nothing here clicks the ⚙ button: that decision lands an async tick
  // after this answer, so a blind click is as likely to close the panel as to open it.
  await page.route('**/api/ai/lite/status', (route) => route.fulfill({ json: { enabled: false } }));
  await page.goto('/app');
  // WAIT for the cold-boot auto-open explicitly, the way `_svg-import.ts` does, rather than
  // leaning on the 7 s default. `/app` boots through a watchdog and a durable-store hydration
  // that falls back to localStorage only after 4 s
  // (`root/keep-boot-watchdog-connection-check-working`), so on a slow
  // machine the wizard mounts uncomfortably close to the deadline. That is what made this
  // helper fail a DIFFERENT random subset of the file on every run in a cloud container on
  // 2026-09-06, always here, always before anything the tests are about (e2e/AGENTS.md).
  await page.locator('.wz-modal').waitFor({ state: 'visible', timeout: 10_000 });
  await expect(page.locator('.wz-modal')).toBeVisible();
  await page.locator('[data-entry="ai"]').click();
  await chooseNoacgAgent(page);
  await expect(page.getByTestId('ai-settings')).toBeVisible();
}

test('the sheet has no tier chooser and shows the hosted note plus one own-account switch', async ({ page }) => {
  await openAiSettings(page);
  const sheet = page.getByTestId('ai-settings');
  await expect(sheet.getByTestId('ai-tier')).toHaveCount(0);
  await expect(sheet.getByRole('radiogroup')).toHaveCount(0);
  await expect(sheet.getByTestId('ai-hosted-note')).toBeVisible();
  await expect(sheet.getByTestId('ai-own-key')).toBeVisible();
  await expect(sheet.getByTestId('ai-own-key').getByRole('checkbox')).toBeChecked();
  await expect(sheet).not.toContainText(/NoaCG Lite|NoaCG Pro/);
});

test("the user's own coding agent is the recommended route, first and above the built-in generator", async ({ page }) => {
  // Owner, 2026-08-26 and 2026-09-03 (https://github.com/NoaCG/NoaCG-Studio/blob/745c6f2dcd9ce5e82cc6655c652e08f0568800fd/docs/backlog/byo-key-and-create-with-ai-guidance.md):
  // steer users to their own Claude Code before any key entry. Owner, 2026-09-27: it is the
  // RECOMMENDED route, so it is the step's first block, always open, above the built-in
  // generator - never a one-line disclosure the generator outranks. Owner, 2026-09-28: and on
  // arrival it is ALONE, the NoaCG agent one secondary button under it (e2e/ai.spec.ts pins
  // the arrival state). With nothing to outrank it wears no tag.
  await openAiSettings(page);
  const route = page.getByTestId('ai-agent-route');
  await expect(route).not.toContainText('Recommended');
  // One way in per agent, the same steps the Tools page and the docs show (src/docs/agentRoutes.ts).
  await expect(route.getByRole('radio')).toHaveCount(4);
  await expect(route.getByRole('radio', { name: 'Claude Code' })).toBeChecked();
  await expect(page.getByTestId('ai-builtin')).toContainText('NoaCG agent');
  const routeFirst = await page.evaluate(() => {
    const card = document.querySelector('[data-testid="ai-agent-route"]');
    const builtin = document.querySelector('[data-testid="ai-builtin"]');
    return Boolean(card && builtin && card.compareDocumentPosition(builtin) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  expect(routeFirst).toBe(true);
  const body = page.getByTestId('ai-agent-route-body');
  // The commands are docs/AGENT_CLI.md's Distribution table: Claude Code's documented one-command
  // install (a session command since 2.1.275), and Codex's two terminal commands. Only the picked
  // agent's steps show.
  await expect(body).toContainText('/plugin install noacg --marketplace NoaCG/NoaCG-Studio');
  await expect(body).not.toContainText('codex plugin');
  await route.getByRole('radio', { name: 'Codex' }).check();
  await expect(body).toContainText('codex plugin marketplace add NoaCG/NoaCG-Studio --sparse .claude-plugin --sparse cli');
  await expect(body).toContainText('codex plugin add noacg@noacg-studio');
  await expect(body).not.toContainText('/plugin install');
  await route.getByRole('radio', { name: 'Antigravity' }).check();
  await expect(body).toContainText('npx -y @noacg/cli@latest skill install antigravity');
  // From an installed route, one click to the paste-in prompt, on the reviewed CLI version.
  await route.getByTestId('ai-agent-no-install').click();
  await expect(route.getByRole('radio', { name: 'Other' })).toBeChecked();
  await expect(body.getByTestId('ai-agent-prompt')).toHaveText(AGENT_PROMPT);
  await expect(route.getByRole('link')).toHaveAttribute('href', '/docs#agent-install');
  await route.getByRole('radio', { name: 'Claude Code' }).check();
  // Honest about what it needs. Somebody with no agent is answered by the button under the card
  // they have just pressed, so the card no longer carries a "No coding agent?" line of its own.
  await expect(route).toContainText('a terminal');
  await expect(route).not.toContainText('No coding agent?');
  // In the sheet the pointer comes BEFORE the hosted note and own-account switch.
  const sheet = page.getByTestId('ai-settings');
  const pointerFirst = await sheet.evaluate((el) => {
    const pointer = el.querySelector('[data-testid="ai-agent-pointer"]');
    const hosted = el.querySelector('[data-testid="ai-hosted-note"]');
    const ownKey = el.querySelector('[data-testid="ai-own-key"]');
    return Boolean(
      pointer && hosted && ownKey
      && pointer.compareDocumentPosition(hosted) & Node.DOCUMENT_POSITION_FOLLOWING
      && pointer.compareDocumentPosition(ownKey) & Node.DOCUMENT_POSITION_FOLLOWING
    );
  });
  expect(pointerFirst).toBe(true);
  // And the own-account switch tells a coding-agent user they do not need it.
  await expect(sheet.getByTestId('ai-own-key')).toContainText('you do not need this');
  // The card has no Hide, and the sheet's pointer scrolls back up to it from down the step.
  await expect(page.getByTestId('ai-agent-route-toggle')).toHaveCount(0);
  await sheet.getByTestId('ai-own-key').scrollIntoViewIfNeeded();
  await expect(body).not.toBeInViewport();
  await sheet.getByRole('button', { name: 'Show me' }).click();
  await expect(body).toBeInViewport();
});

test('each install block copies its lines whole, and says so', async ({ page, context }) => {
  // https://github.com/NoaCG/NoaCG-Studio/blob/0a6fdab63c9854b1e4bf63f251016781d1a8919e/docs/backlog/install-lines-need-a-copy-control.md: select-then-copy is two motions and the
  // second has no feedback, so a partial copy looks whole until the paste fails in a terminal.
  // The button puts the WHOLE block on the clipboard and says it did.
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openAiSettings(page);
  const body = page.getByTestId('ai-agent-route-body');
  await expect(body).toBeVisible();
  // Windows returns native CRLF even when writeText receives LF. Check the full
  // command text, independent of the operating system's newline representation.
  const clipboard = () => page.evaluate(async () => (await navigator.clipboard.readText()).replace(/\r\n/g, '\n'));

  const claude = body.getByTestId('ai-agent-cmd-claude-copy');
  await expect(claude).toHaveText('Copy');
  await claude.click();
  await expect(claude).toHaveText('Copied');
  expect(await clipboard()).toBe('/plugin install noacg --marketplace NoaCG/NoaCG-Studio');
  // The confirmation fades back, so the next press can say it again.
  await expect(claude).toHaveText('Copy', { timeout: 4_000 });

  await page.getByTestId('ai-agent-route').getByRole('radio', { name: 'Codex' }).check();
  await body.getByTestId('ai-agent-cmd-codex-copy').click();
  expect(await clipboard()).toBe('codex plugin marketplace add NoaCG/NoaCG-Studio --sparse .claude-plugin --sparse cli\ncodex plugin add noacg@noacg-studio');
});

test('the bring-your-own-key picker lists exactly the four providers a user can pay', async ({ page }) => {
  await openAiSettings(page);
  const providers = page.locator('#ai-provider option');
  await expect(providers).toHaveText(['OpenAI', 'Anthropic', 'Google', 'Hugging Face']);
});

test('a model row carries its price per 1M tokens and says which key pays for it', async ({ page }) => {
  await openAiSettings(page);
  // The suggestion rows live in a datalist, so they are read as text rather than as visible
  // elements - the browser owns their presentation.
  const rows = page.locator('[data-testid="ai-model-options"] option');
  await expect(rows.first()).toHaveText(/\$1\.25 in \/ \$10\.00 out per 1M · your key/);
  await expect(page.getByTestId('ai-model-cost')).toContainText('$1.25 in / $10.00 out per 1M');
  await expect(page.getByTestId('ai-model-cost')).toContainText('Charged to your OpenAI key.');
});

test('a provider is asked for the credential IT issues, not for an "API key" it has none of', async ({ page }) => {
  // Hugging Face issues user access TOKENS and has no API keys at all, so a field labelled
  // "Hugging Face key" sends a customer looking for a page that does not exist. Verified
  // against a real token on 2026-08-14; the wording is what was wrong, not the route.
  await openAiSettings(page);
  await page.locator('#ai-provider').selectOption('huggingface');
  await expect(page.getByLabel('Hugging Face token')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Store token' })).toBeVisible();
  await page.locator('#ai-provider').selectOption('openai');
  await expect(page.getByLabel('OpenAI key')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Store key' })).toBeVisible();
});

test('the own-account route runs on a key the user owns, never on the funded route', async ({ page }) => {
  // The saved route is the managed transport - the harness default, and what every bench sets.
  // Entering the route must move it onto a real bring-your-own-key provider, or it spends
  // NoaCG's credential under a promise that says the opposite.
  await page.addInitScript(() =>
    localStorage.setItem('spx-gfx-ai', JSON.stringify({
      tier: 'custom',
      provider: 'vercel',
      model: 'alibaba/qwen3-coder-next',
    })),
  );
  await openAiSettings(page);
  await expect(page.locator('#ai-provider')).toHaveValue('openai');
  await expect(page.locator('#ai-model')).not.toHaveValue('alibaba/qwen3-coder-next');
});

test('nothing a user reads names the transport NoaCG funds', async ({ page }) => {
  await openAiSettings(page);
  const step = page.locator('.wz-step');
  const shown = (await step.innerText()) + ' ' + (await page.getByTestId('ai-settings').innerText());
  // Vercel, "AI Gateway" and OpenRouter are all plumbing: which pipe NoaCG reaches a model
  // through is not a product decision, and naming one dates the copy to whatever it was built
  // on. `openai` as a PROVIDER is fine and expected - it is the user's own key.
  expect(shown).not.toMatch(/vercel|gateway|openrouter/i);
});
