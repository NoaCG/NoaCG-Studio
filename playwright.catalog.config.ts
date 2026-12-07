import { defineConfig, devices } from '@playwright/test';
import { devPort } from './scripts/dev-port.mjs';
import { localWorkers, validateCloudWorkerRequest } from './scripts/e2e-workers.mjs';
import { replacesReporters } from './scripts/e2e-run-integrity.mjs';

// A `--reporter` on the command line replaces the reporters below, the scope guard among them, so
// `npm run test:e2e:catalog -- --reporter=dot` would bench without checking what it measured.
if (replacesReporters(process.argv)) {
  throw new Error('playwright.catalog.config.ts: --reporter would replace the catalog scope guard (e2e/catalog/_bench-scope.mjs); run without it.');
}

// The catalog-wide quality gate: e2e/catalog/catalog-bench.spec.ts's calibration tripwire benches
// every catalog variant across every category. It's excluded from the default offline suite
// (playwright.config.ts's testIgnore) because it only needs to run when the catalog or the
// runtime bench itself changes - same reasoning as scripts/type-floor.mjs and
// scripts/overflow-sweep.mjs, which are also NOT part of the default merge-gate suite.
//
// Run with `npm run test:e2e:catalog`. Same offline pinning as the default suite (no backend,
// no AI provider) - the tripwire only exercises src/validation/runtimeBench.ts against
// src/templates/catalog.ts, so it needs nothing else from the app.
const base = `http://127.0.0.1:${devPort()}`;
const cloudLimits = validateCloudWorkerRequest();

export default defineConfig({
  ...cloudLimits,
  testDir: './e2e/catalog',
  timeout: 30_000,
  expect: { timeout: 7_000 },
  fullyParallel: true,
  // Same memory-derived count as playwright.config.ts, and this is the gate that needs it most:
  // it benches every catalog variant, so it runs longest and holds the machine for the whole of
  // it. CI keeps a fixed 4 - a hosted runner's free memory says nothing useful about how much
  // work it can take, and its load is not shared with anyone trying to use the machine.
  workers: Math.min(process.env.CI ? 4 : localWorkers(), cloudLimits.workers ?? Infinity),
  retries: 0,
  // A committed `test.only` would drop every other test in the run; on CI it fails the run instead
  // (cicd-improvement ci05; eslint.config.js refuses it before it is committed).
  forbidOnly: Boolean(process.env.CI),
  // The scope guard (e2e/catalog/_bench-scope.mjs) fails a run whose bench units did not measure
  // exactly the selected designs, scoped or full (cicd-improvement ci12). Before the integrity
  // reporter, which stays last.
  reporter: [['list'], ['./e2e/catalog/_bench-scope.mjs'], ['./scripts/e2e-run-integrity.mjs']],
  // Also the cross-checkout queue: two suites on one 16 GB laptop exhaust it rather than
  // sharing it, and this one overlapping anything else is the worst case of that.
  globalSetup: './e2e/_offline-guard.ts',
  use: {
    baseURL: base,
    // `retries: 0` above means on-first-retry never fires, so this costs nothing either way -
    // it is left as the honest description of when a trace would be wanted.
    trace: 'on-first-retry',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    // The port is passed so the server reserves exactly the number this config waits on.
    command: `npm run dev -- --host 127.0.0.1 --port ${devPort()} --strictPort`,
    url: base,
    // Never adopts a server someone else started: its api/ handlers would hold that person's
    // backend and admin key, which the offline guard cannot see (issue #2511, playwright.config.ts).
    reuseExistingServer: false,
    timeout: 60_000,
    // The SAME offline pin as playwright.config.ts, including the managed AI keys - the
    // offline guard reads the server's real env, so a checkout with a local .env fails the
    // guard under any shorter list (found the day a worktree first carried one).
    env: {
      // No file watching (vite.config.ts, `watch`), so a mid-run edit cannot split a module (#1897).
      NOACG_E2E_SERVER: '1',
      VITE_SUPABASE_URL: '',
      VITE_SUPABASE_ANON_KEY: '',
      // THE SERVER'S OWN HALF (issue #2495). The two above are the BROWSER's; the api/ handlers
      // this server mounts prefer these, and Playwright merges webServer.env over the shell
      // rather than replacing it, so without them a shell that names production hands the
      // offline suite's own dev server a production backend and an admin key - and
      // `e2e/admin.spec.ts` calls a handler that reads `system_settings` with it. CI never set
      // them; a developer's shell does.
      SUPABASE_URL: '',
      SUPABASE_ANON_KEY: '',
      SUPABASE_SECRET_KEY: '',
      SUPABASE_SERVICE_ROLE_KEY: '',
      VITE_RENDER_API: '1',
      VITE_AI_PROVIDER: '',
      VITE_AI_MODEL: '',
      VITE_AI_PROXY_URL: '',
      ANTHROPIC_API_KEY: '',
      OPENAI_API_KEY: '',
      GOOGLE_API_KEY: '',
      GEMINI_API_KEY: '',
      AI_GATEWAY_API_KEY: '',
      VERCEL_OIDC_TOKEN: '',
      HF_TOKEN: '',
      HUGGINGFACE_TOKEN: '',
      HUGGINGFACE_API_KEY: '',
      AI_KEY_ENCRYPTION_SECRET: '',
      // Pinned off with the keys above, and in BOTH offline configs: this list enumerates what
      // it clears, so a new switch added to only one of them is a real credential reaching one
      // suite's dev server (measured on Google, 2026-08-14).
      AI_PRO_ENABLED: '',
    },
  },
});
