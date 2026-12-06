import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: '.',
  testMatch: 'hosted-editor-125-probe.spec.ts',
  outputDir: '../test-results/hosted-editor-125',
  timeout: 125_000,
  expect: { timeout: 12_000 },
  retries: 0,
  workers: 1,
  reporter: 'list',
});\n