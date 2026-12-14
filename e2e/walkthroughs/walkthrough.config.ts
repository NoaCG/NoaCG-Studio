// THE CONTROL WALKTHROUGHS (docs/work-specs/show-control-surfaces/spec.md, "Measure"): the offline
// suite's server and browser, pointed at a folder no suite runs, the way playwright.instrument.config.ts
// keeps the timing instruments out of the suites. Its file is not a `.spec.ts`, so neither the
// offline nor the configured config collects it; it runs when asked, through the job queue:
//
//   npm run queue -- "npx playwright test --config=e2e/walkthroughs/walkthrough.config.ts" --cap 12
//
// It writes receipt.md and receipt.json into the folder WALKTHROUGH_OUT names (default:
// walkthrough-output/), or receipt-incomplete.* when a test failed.
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';
import base from '../../playwright.config';

const root = fileURLToPath(new URL('../../', import.meta.url));
const servers = [base.webServer ?? []].flat();

export default defineConfig({
  ...base,
  testDir: '.',
  testMatch: 'control-walkthroughs.ts',
  testIgnore: [],
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 10 * 60_000,
  reporter: [['list']],
  // The base config's paths are relative to the repository root; this file sits two folders down.
  globalSetup: `${root}e2e/_offline-guard.ts`,
  webServer: servers.map((server) => ({ ...server, cwd: root })),
  outputDir: `${root}walkthrough-output/test-results`,
  projects: [{ name: 'walkthrough', use: { ...devices['Desktop Chrome'] } }],
});
