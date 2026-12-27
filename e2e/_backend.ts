import type { BrowserContext, Page } from '@playwright/test';

/**
 * Tell the app, before it boots, that it has a backend at `url`: the one answer
 * src/backend/config.ts gives, on the dev server and the e2e build alike. No remote project and no
 * credentials are involved; the spec routes `url` and answers for it. Every document the page or
 * context opens from then on sees it.
 */
export async function standInBackendConfig(target: Page | BrowserContext, url: string): Promise<void> {
  await target.addInitScript((config) => {
    (window as unknown as { __noacgBackend: typeof config }).__noacgBackend = config;
  }, { url, anonKey: 'stand-in-key' });
}
