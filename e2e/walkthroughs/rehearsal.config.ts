// The dashboard rehearsal (./dashboard-rehearsal.ts), run as the control walkthroughs are:
// With PICTURES set, screenshots are taken at twice the size, for a person to read.
//   npm run queue -- "npx playwright test --config=e2e/walkthroughs/rehearsal.config.ts" --cap 5
import { defineConfig } from '@playwright/test';
import walkthrough from './walkthrough.config';

export default defineConfig({ ...walkthrough, testMatch: 'dashboard-rehearsal.ts', timeout: 100_000, use: { ...walkthrough.use, actionTimeout: 10_000, ...(process.env.PICTURES ? { launchOptions: { args: ['--force-device-scale-factor=2'] } } : {}) } });
