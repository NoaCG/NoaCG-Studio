import { defineConfig } from '@playwright/test';

// A config with no globalSetup, so `e2e/_configured-guard.ts` never runs: the way a configured
// spec is reached past the suite's first check. scripts/configured-target.test.mjs runs it to
// prove the second one, in e2e/configured/_helpers.ts. It opens no browser and no connection.
export default defineConfig({ testDir: '.', testMatch: 'key-use.ts', workers: 1, reporter: 'line' });
