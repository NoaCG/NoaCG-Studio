import { devices } from '@playwright/test';
import config from '../playwright.config';

/** The same specs in the two engines the suite does not run in: `playwright test -c e2e/engines.config.ts <spec>`. */
export default {
  ...config,
  testDir: '.',
  projects: [
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
};
