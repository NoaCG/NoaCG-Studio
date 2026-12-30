import { execSync } from 'node:child_process';
import { defineConfig, loadEnv, type Plugin, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';
import { claimDevPorts, reservesPorts, writeLaunchConfig } from './scripts/dev-port.mjs';
import { assertConfiguredTarget, MEASURE_BACKEND_FILE } from './scripts/configured-target.mjs';
import { panelBackendPlugin } from './scripts/panelBackendPlugin.mjs';
import { catalogIndexJson, catalogIndexPlugin, withSsrServer } from './scripts/catalogIndexPlugin.mjs';
import { skewProtectionPlugin } from './scripts/skewProtectionPlugin.mjs';
import { renderApiPlugin } from './scripts/renderDevPlugin.mjs';
import { aiApiPlugin } from './scripts/aiDevPlugin.mjs';
import { eventsApiPlugin } from './scripts/eventsDevPlugin.mjs';
import { meApiPlugin } from './scripts/meDevPlugin.mjs';
import { dataApiPlugin } from './scripts/dataDevPlugin.mjs';
import { renderChangelogHtml } from './scripts/changelog.mjs';
import { renderLatestHtml, renderUpdatesHtml } from './scripts/whats-new.mjs';
import { renderNowHtml, renderRoadmapHtml } from './scripts/roadmap.mjs';
import { renderSiteChrome } from './scripts/site-nav.mjs';
import { CLI_VERSION, renderAgentPrompt } from './scripts/agent-prompt.mjs';
import { docsTexts } from './scripts/docs-text.mjs';
import { AGENT_ROUTES_MARKER, renderAgentRoutes } from './src/docs/agentRoutes.ts';
import { SVG_GALLERY_MARKER, contentType, libraryDownload, libraryDownloads, renderSvgGallery } from './scripts/svg-files.mjs';
import { appCleanUrl } from './scripts/app-clean-url.mjs';
import { HUB_MARKER, catalogEntries, renderTemplatesHub } from './scripts/catalog-pages.mjs';

// NoaCG Studio — dev/build config.
// Twenty-two pages: index.html is the static public landing at "/", docs.html is the public docs
// home at "/docs" (static, indexed, no React), app.html is the editor at
// "/app", output.html is
// the browser-output renderer at "/output" (capability URL, docs/CLOUD_PLAYOUT.md §3),
// join.html is the public AUDIENCE page at "/join" (docs/INTERACTIVE_PLAYOUT_PLAN.md Phase 5),
// ograf.html is the public OGRAF page (what it is, and free starters) at "/ograf" (docs/OGRAF.md), and
// bridge.html is the headless BRIDGE at "/bridge" the `noacg` CLI / MCP server drives
// (noindex, docs/AGENT_CLI.md), and tools.html is the public TOOLS page at "/tools"
// (static, indexed): NoaCG Bridge, the Companion module and the NoaCG CLI, the tools you install, casparcg.html ("/casparcg") is the public CasparCG page, sofie.html ("/sofie") the Sofie guide,
// obs-scoreboard.html ("/obs-scoreboard") is the Club Scorebug guide, compare.html ("/compare") and compare/<product>.html are the comparison pages,
// and svg-templates.html ("/svg-templates") is the
// Template Library: every SVG template by package (scripts/svg-files.mjs). whats-new.html
// ("/whats-new") and roadmap.html ("/roadmap") are public pages whose lists are generated at
// build from docs/whats-new/ and docs/GOALS.md (generatedPages below).
// Vercel serves the clean URLs via cleanUrls (vercel.json); this tiny plugin gives the dev
// and preview servers the same ones. Terms and Privacy are public pages for the optional
// hosted service. `?raw` imports bundle GSAP + template snippets.
// The routing itself is scripts/app-clean-url.mjs, so a test can serve a built page with the same rules.

/**
 * THE PAGES WHOSE LISTS ARE GENERATED: What's new from the notes in docs/whats-new/, and the
 * roadmap from docs/GOALS.md with its public wording. Each page holds a marker comment that this
 * replaces, in the dev server on every request and in the build once. The render functions throw
 * when a note is not fit to publish or the roadmap is out of step with GOALS, so neither page can
 * be built from bad input; the same checks also run as build gates (scripts/whats-new.mjs,
 * scripts/roadmap.mjs), so the refusal reads the same from the command line.
 */
const GENERATED: Record<string, () => string> = {
  '<!--whats-new:updates-->': () => renderUpdatesHtml(),
  // Every version of each tool, from its own change list (scripts/changelog.mjs).
  '<!--changelog:tools-->': () => renderChangelogHtml(),
  '<!--roadmap:columns-->': () => renderRoadmapHtml(),
  // The landing's What's new section: the newest update and the roadmap's Now items.
  '<!--whats-new:latest-->': () => renderLatestHtml(),
  '<!--roadmap:now-->': () => renderNowHtml(),
  // One way in for each coding agent, prompt included, on Tools and in the docs (src/docs/agentRoutes.ts).
  [AGENT_ROUTES_MARKER]: () => renderAgentRoutes(renderAgentPrompt()),
  // The Template Library: every SVG template by package, with its previews (scripts/svg-files.mjs).
  [SVG_GALLERY_MARKER]: () => renderSvgGallery(),
};

/** A page's source with every generated part it asks for filled in. */
const fillGenerated = (html: string): string =>
  Object.entries(GENERATED).reduce((out, [marker, render]) => (out.includes(marker) ? out.replace(marker, () => render()) : out), html);

/** The docs as plain text for agents, /llms.txt and /docs/<guide>.md (scripts/docs-text.mjs). */
function docsTextPlugin(): Plugin {
  return {
    name: 'docs-text',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0];
        if (!url.endsWith('.md') && url !== '/llms.txt') return next();
        const text = docsTexts(fillGenerated).get(url);
        if (text === undefined) return next();
        res.setHeader('Content-Type', `text/${url.endsWith('.md') ? 'markdown' : 'plain'}; charset=utf-8`);
        res.end(text);
      });
    },
    generateBundle() {
      if (this.environment && this.environment.name !== 'client') return;
      for (const [url, source] of docsTexts(fillGenerated)) this.emitFile({ type: 'asset', fileName: url.slice(1), source });
    },
  };
}

function measureBackendStamp(url: string): Plugin {
  return {
    name: 'noacg-measure-backend',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: MEASURE_BACKEND_FILE, source: JSON.stringify({ VITE_SUPABASE_URL: url }) });
    },
  };
}

/**
 * THE TEMPLATE LIBRARY'S DOWNLOADS (scripts/svg-files.mjs): each SVG and preview, the whole
 * library's zip and one zip per package, made from docs/tutorials/template-library/ rather than
 * committed. The dev server answers a request from the sources; the build writes every file into
 * the output under downloads/. The addresses of the two sets before TL3 are redirects in vercel.json.
 */
function templateLibraryDownloads(): Plugin {
  return {
    name: 'template-library-downloads',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0];
        if (!url.startsWith('/downloads/')) return next();
        libraryDownload(url).then((bytes) => {
          if (!bytes) return next();
          res.setHeader('Content-Type', contentType(url));
          res.end(bytes);
        }, next);
      });
    },
    async generateBundle() {
      if (this.environment && this.environment.name !== 'client') return;
      for (const [url, source] of await libraryDownloads()) this.emitFile({ type: 'asset', fileName: url.slice(1), source });
    },
  };
}

/** app.html's practice page may reach the build's own backend. An https one needs no word; a local or
 *  self-hosted one on plain http is named, by its origin alone. */
function practiceBackend(url: string): Plugin {
  return {
    name: 'practice-backend',
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => html.replace('__NOACG_HTTP_BACKEND__', () => (/^http:\/\/[\w.:[\]-]+/i.exec(url.trim()) ?? [''])[0]),
    },
  };
}

function generatedPages(loadBuildHub: () => Promise<string>): Plugin {
  // The templates hub's list comes from the catalog, which only an SSR loader can read: the dev
  // server's own, on each request, and in the build a middleware-mode server shared with
  // /catalog-index.json (scripts/catalogIndexPlugin.mjs).
  let dev: ViteDevServer | null = null;
  let hub: string | null = null;
  let building = false;
  return {
    name: 'generated-pages',
    configResolved(config) {
      building = config.command === 'build';
    },
    configureServer(server) {
      dev = server;
    },
    async buildStart() {
      // A server runs buildStart too, and the loader below is a server: only a real build asks.
      if (!building || (this.environment && this.environment.name !== 'client')) return;
      hub = await loadBuildHub();
    },
    transformIndexHtml: {
      order: 'pre',
      async handler(html, ctx) {
        let out = fillGenerated(html);
        if (out.includes(HUB_MARKER)) {
          const list = dev ? renderTemplatesHub(await catalogEntries(dev)) : hub;
          if (list === null) throw new Error(`generated-pages: no templates hub list for ${ctx.path}`);
          out = out.replace(HUB_MARKER, () => list);
        }
        // The top bar and the footer, one of each for every public page (scripts/site-nav.mjs).
        return renderSiteChrome(out, ctx.path);
      },
    },
  };
}

/**
 * RESERVE THIS CHECKOUT'S DEV PORT WHEN, AND ONLY WHEN, A SERVER IS ABOUT TO LISTEN
 * (scripts/dev-port.mjs). Not for `vite build`, and not for a middleware-mode server - the build's
 * prerender and several tests load this config through `createServer` and never bind a port. A
 * port the server was TOLD (`--port`, as the Playwright configs and dev-worktree pass) is the one
 * reserved, or the start fails loudly; with none, the reservation decides. Until 2026-10-08 this
 * file asked for the port while building its config object, so every build and every test that
 * loaded it held a port for the worktree's whole life.
 */
function devPortReservation(): Plugin {
  return {
    name: 'noacg-dev-port',
    config(config, { command, isPreview }) {
      if (command !== 'serve' || config.server?.middlewareMode) return;
      const asked = isPreview ? config.preview?.port : config.server?.port;
      // A preview with no port named keeps Vite's own default where no reservation is involved
      // (the primary checkout, a DEV_PORT override), so `npm run preview` beside `npm run dev`
      // still works there.
      if (isPreview && asked == null && !reservesPorts()) return;
      const record = claimDevPorts({ port: asked ?? null });
      // Keep the Claude preview launch config pointing at the port just reserved.
      writeLaunchConfig();
      const port = asked ?? record.port;
      return isPreview ? { preview: { port, strictPort: true } } : { server: { port, strictPort: true } };
    },
  };
}

/**
 * THE BUILD A PAGE REPORTS (src/control/livePath.ts `LIVE_BUILD`): the short commit, so a renderer
 * on air can say which deploy it was loaded from. Vercel hands the commit in the build env; a local
 * build or dev server asks the checkout; neither means `dev`.
 */
function buildStamp(): string {
  let sha = process.env.VERCEL_GIT_COMMIT_SHA ?? '';
  if (!sha) {
    try {
      sha = execSync('git rev-parse HEAD', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
      // not a checkout: `dev` below
    }
  }
  return sha ? sha.slice(0, 7) : 'dev';
}

const KEEP_NAMES = { function: true, class: true };

export default defineConfig(({ command, mode }) => {
  const isBuild = command === 'build';
  const measureHooks = process.env.VITE_MEASURE_HOOKS === '1';
  // A build or server a test or a measurement starts (#2508, below).
  const testRun = Boolean(process.env.NOACG_E2E_SERVER) || measureHooks || mode === 'e2e';
  // Read once, and only where it is used: the serve path fills process.env from it, and the
  // test/measurement check reads it. The site's own build never reads it here.
  const fileEnv = command === 'serve' || testRun ? loadEnv(mode, process.cwd(), '') : {};
  if (command === 'serve') {
    // The dev server mounts the REAL api/ handlers (aiDevPlugin/renderApiPlugin), and they
    // read server-only configuration from process.env exactly as they do on Vercel — but
    // Vite loads .env files only into import.meta.env, never process.env. Fill the gap at
    // serve time so `AI_LITE_*`, provider keys, and the render config work locally the way
    // production works. Only MISSING keys are filled: an inline env var (or a Playwright
    // webServer.env override, e.g. the offline suite's blanked Supabase vars) always wins.
    for (const [key, value] of Object.entries(fileEnv)) {
      if (!(key in process.env)) process.env[key] = value;
    }
  }
  // A TEST OR A MEASUREMENT NEVER BUILDS OR SERVES AGAINST A BACKEND IT MAY NOT DESTROY (#2508).
  // A server a Playwright config starts sets NOACG_E2E_SERVER, a measurement build sets
  // VITE_MEASURE_HOOKS=1 and the browser suite's build is `--mode e2e`; each is judged by the rule
  // every configured run uses, on what this build will actually see (the shell over the .env
  // files, as Vite merges them). The site's own builds set none of the three and are untouched.
  // A bundle inlines only the browser's half; the api/ handlers run only under a server.
  const seen: Record<string, string | undefined> = { ...fileEnv, ...process.env, ...(isBuild ? { SUPABASE_URL: '' } : {}) };
  if (testRun) assertConfiguredTarget(seen, `this ${isBuild ? 'build' : 'server'} for a test or a measurement`);
  // THE E2E BUILD (`npm run build:e2e`, served to the browser suite): the app's bundle with
  // function and class names kept (below), the source-module registry specs reach through
  // (src/app/e2eModules.ts), and the app's test seams on. It is NOT the minified app users get.
  // `__NOACG_E2E__` is the one switch, and only the build MODE sets it: a `VITE_` variable from
  // the environment or a .env file can never turn the registry or the seams on in a production
  // build (scripts/check-no-e2e-in-dist.mjs proves the built dist carries neither).
  const e2e = mode === 'e2e';
  // Both outputs read the same catalog graph. Share one middleware server per client build,
  // including each watch rebuild. Dev requests still use the live dev server.
  let builtCatalogIndex: string | null = null;
  const loadBuildHub = () => {
    builtCatalogIndex = null;
    return withSsrServer(async (server: ViteDevServer) => {
      const hub = renderTemplatesHub(await catalogEntries(server));
      builtCatalogIndex = await catalogIndexJson(server);
      return hub;
    });
  };
  const loadBuildIndex = () => {
    if (builtCatalogIndex === null) throw new Error('catalog index: the client build did not load the catalog');
    return builtCatalogIndex;
  };
  return {
    // Two test servers in one checkout must not write one dependency cache (scripts/configured-lanes.mjs).
    ...(process.env.NOACG_VITE_CACHE_DIR ? { cacheDir: process.env.NOACG_VITE_CACHE_DIR } : {}),
    define: {
      __NOACG_BUILD__: JSON.stringify(buildStamp()),
      __NOACG_E2E__: JSON.stringify(e2e),
      // Every test starts as a first-time visitor: the production page's tour waits for its own spec.
      __NOACG_TEST_RUN__: JSON.stringify(testRun),
      // The reviewed CLI version, so the studio's Create with AI card shows the same paste-in
      // prompt as the Tools page and the docs (src/docs/agentRoutes.ts).
      __NOACG_CLI_VERSION__: JSON.stringify(CLI_VERSION),
    },
    // renderApiPlugin mounts the real api/render handlers on the dev server, so the cloud
    // render loop runs fully offline (local Remotion executor) during development.
    plugins: [
      devPortReservation(),
      react(),
      appCleanUrl(),
      generatedPages(loadBuildHub),
      practiceBackend(String(loadEnv(mode, process.cwd(), 'VITE_SUPABASE_URL').VITE_SUPABASE_URL ?? '')),
      templateLibraryDownloads(),
      docsTextPlugin(),
      renderApiPlugin(),
      aiApiPlugin(),
      eventsApiPlugin(),
      meApiPlugin(),
      dataApiPlugin(),
      // /panel.json: where the Companion module finds this app's backend (scripts/panelBackendPlugin.mjs).
      panelBackendPlugin(),
      // /catalog-index.json: the catalog the remote MCP connector reads (scripts/catalogIndexPlugin.mjs).
      catalogIndexPlugin(loadBuildIndex),
      // ?dpl=<deployment id> on every built file reference, on a Vercel build with Skew Protection
      // on, so an open page keeps loading its own deploy (scripts/skewProtectionPlugin.mjs).
      skewProtectionPlugin(),
      // A measurement build records the backend it was given, which the harness judges before it
      // serves the build (MEASURE_BACKEND_FILE in scripts/configured-target.mjs, #2508).
      ...(measureHooks && isBuild ? [measureBackendStamp(seen.VITE_SUPABASE_URL ?? '')] : []),
    ],
    // strictPort: the port is this checkout's identity (playwright + the dev scripts derive
    // the same number), so failing loudly beats silently drifting onto a neighbour's port. The
    // number itself is reserved by devPortReservation() above, at the moment a server starts.
    // open: skipped on CI runners — there is no browser to open, only Playwright's.
    // watch: off for a server a Playwright config starts (playwright.config.ts,
    // playwright.catalog.config.ts, playwright.live.config.ts and playwright.endurance.config.ts
    // each set NOACG_E2E_SERVER; a new config that starts its own server needs it too), so a
    // source edit mid-run causes no reloads and no second module copies. With watching on, Vite
    // stamps the app's imports with ?t=, while a spec's `import('/src/...')` asks for the bare URL
    // and gets a second copy whose store nothing renders (#1897). A file first requested after
    // an edit is still read fresh from disk.
    server: { strictPort: true, open: !process.env.CI, ...(process.env.NOACG_E2E_SERVER ? { watch: null } : {}) },
    build: {
      // es2017, not es2020: CasparCG 2.3.x LTS (the common student/school install) embeds a
      // Chromium 71 CEF (CEF 3.3578 - read off libcef.dll and the output page's own `&debug=1`
      // line on the v2.3.3-lts-stable download, 2026-09-10; an earlier guess here said 63) that
      // cannot PARSE optional chaining / nullish coalescing. The output page died there with
      // "Uncaught SyntaxError: Unexpected token ?" on a real server.
      // Lowering the target transpiles the syntax across every bundle (runtime APIs are
      // shimmed in output.html, the one page those renderers load).
      target: 'es2017',
      // DO NOT turn on `keepNames` here. preview/composeDocument.ts serializes functions into the
      // preview document with `.toString()` and binds each one under `fn.name`, which is how the
      // emitted source's own call sites (minified along with it) still resolve. `keepNames`
      // restores `.name` to the SOURCE spelling while leaving those call sites minified, which is
      // exactly the mismatch that killed the editor's stage and Play button on the deployed site
      // in 2026-08 - and `scripts/check-preview-serialization.mjs` cannot see it, because the
      // source would still be correct.
      outDir: e2e ? 'dist-e2e' : 'dist',
      // Source maps on the e2e build only: the traced spec map reads which source file each bundled
      // function came from (scripts/e2e-build-sources.mjs, e2e/_trace.ts).
      ...(e2e ? { sourcemap: true } : {}),
      // The e2e build's manifest tells e2e/_door.ts where the registry chunk landed, for documents
      // the app does not boot. The site's own build reads it for /bridge-files.json, with the
      // licences of the code (scripts/write-bridge-files.mjs).
      manifest: true,
      license: !e2e,
      // The e2e build keeps function and class names UNMANGLED, which is not the `keepNames`
      // above: the identifiers themselves keep their source spelling, so call sites and `.name`
      // agree. The suite's fault injectors pick a write out by the function names on its stack
      // (e2e/_saveMatrix.ts, e2e/editor-projects.spec.ts); minified names would match nothing.
      // File names do not survive: a match on one (`saveActions.ts` in e2e/_saveMatrix.ts) must
      // move to a function name before the suite runs on this build.
      rollupOptions: {
        // The e2e build adds the spec registry (src/e2eRegistry.ts) as its own entry at a fixed URL,
        // which every page's door loads (E2E_REGISTRY_URL, src/app/e2eModules.ts). Strict entry
        // signatures keep every shared module out of the page entry chunks, so loading the registry
        // never runs a page's boot (app.html's, say, on /output) as a side effect; e2e/_door.ts
        // refuses a build where it would.
        ...(e2e
          ? {
              output: {
                // No compress pass: it inlines small functions into their callers, and the traced spec map
                // (e2e/_trace.ts) would then credit the caller's file with code from another.
                minify: { mangle: { keepNames: KEEP_NAMES }, compress: false },
                entryFileNames: (chunk: { name: string }) => (chunk.name === 'e2eRegistry' ? 'assets/e2eRegistry.js' : 'assets/[name]-[hash].js'),
              },
              preserveEntrySignatures: 'strict' as const,
            }
          : {}),
        input: {
          landing: 'index.html',
          docs: 'docs.html',
          app: 'app.html',
          output: 'output.html',
          join: 'join.html',
          terms: 'terms.html',
          privacy: 'privacy.html',
          ograf: 'ograf.html',
          bridge: 'bridge.html',
          tools: 'tools.html',
          agents: 'agents.html',
          casparcg: 'casparcg.html',
          sofie: 'sofie.html',
          obsScoreboard: 'obs-scoreboard.html',
          compare: 'compare.html',
          compareSpx: 'compare/spx-graphics.html',
          compareOgrafStudio: 'compare/ograf-studio.html',
          compareLoopic: 'compare/loopic.html',
          compareSingular: 'compare/singular-live.html',
          compareH2r: 'compare/h2r-graphics.html',
          templates: 'templates.html',
          svgTemplates: 'svg-templates.html',
          whatsNew: 'whats-new.html',
          roadmap: 'roadmap.html',
          changelog: 'changelog.html',
          ...(e2e ? { e2eRegistry: 'src/e2eRegistry.ts' } : {}),
        },
      },
    },
  };
});
