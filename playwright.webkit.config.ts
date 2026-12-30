// THE OFFLINE SUITE IN SAFARI'S ENGINE. Playwright's WebKit is the open source engine Safari is
// built on, not Safari itself. It gates nothing: a red test here is a lead to look at, and many are
// the suite's own (a Chromium only API, a pixel read in Chromium). Started by hand, by
// .github/workflows/webkit.yml.
import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

export default defineConfig({
  ...base,
  timeout: 40_000,
  expect: { timeout: 10_000 },
  reporter: [['line'], ['json', { outputFile: process.env.NOACG_WEBKIT_REPORT ?? 'webkit-report.json' }]],
  use: { ...base.use, trace: 'off' },
  projects: [{ name: 'webkit', use: { ...devices['Desktop Safari'], viewport: devices['Desktop Chrome'].viewport, deviceScaleFactor: 1 } }],
});
