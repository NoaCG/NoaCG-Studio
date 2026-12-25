// The public Tools page (tools.html + src/downloads/): NoaCG Bridge, the Companion module
// and the NoaCG CLI.
// It borrows the docs stylesheet and copy buttons, and the landing links it from its nav, a band
// and its footer, so both of those specs ride along. The build makes the Template Library's zips
// and one-at-a-time files from its folder (scripts/svg-files.mjs, vite.config.ts), and the page
// and the Template Library page (/svg-templates) link them.
// covers: {tools.html,src/downloads/**}
// covers: svg-templates.html, scripts/svg-files.mjs, vite.config.ts
//
// THE TEMPLATE LIBRARY (docs/tutorials/template-library/) is a fixture set: e2e/svg-examples.spec.ts
// imports its SVG/ files, so the ignore in scripts/e2e-affected.mjs carves the folder out, and
// downloads.spec.ts rides along because it checks the zips still hold these files.
// covers: docs/tutorials/template-library/**, docs/template-library/coverage.json
//
// THE LANDING PAGE (index.html + src/landing/) carries the ways into this page - its nav, the
// per-section download links, the footer - and the tests below assert them. Without this line a
// landing change planned landing.spec.ts alone and broke main here (PR #477, reverted by #479).
// covers: src/landing/**, index.html
//
// THE CODING-AGENT ROUTES (src/docs/agentRoutes.ts) and their prompt (scripts/agent-prompt.mjs) are
// rendered into this page at build, so a change to a step, the prompt or the CLI version rides along.
// covers: scripts/agent-prompt.mjs, cli/package.json, src/docs/agentRoutes.ts, src/docs/docs.css
// covers: scripts/site-nav.mjs, src/site-chrome.css, scripts/app-clean-url.mjs, vercel.json

import { test, expect, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import JSZip from 'jszip';
import { SVG_TEMPLATES_CARD_URL, SVG_TEMPLATES_URL, TEMPLATE_LIBRARY_ZIP_URL } from '../src/downloads/links';
import { LIBRARY_DIR, LIBRARY_ZIP, LIBRARY_ZIP_URL, SVG_PACKAGES, isListed, packageZip, packageZipUrl, previewsOf, readLibrary } from '../scripts/svg-files.mjs';
import { AGENT_PROMPT } from '../scripts/agent-prompt.mjs';
import { AGENT_ROUTES, NO_INSTALL_LINE } from '../src/docs/agentRoutes';

/** The one inventory, also checked against the live behavior registry and real source assets. */
interface LibraryEntry { slug: string; preview: string; packages: string[]; states?: { preview: string }[]; guide?: string }
const INVENTORY = readLibrary() as LibraryEntry[];
const previews = (entry: LibraryEntry) => previewsOf(entry) as string[];
const inRepo = (file: string) => readFileSync(new URL(`../${LIBRARY_DIR}/${file}`, import.meta.url));

// THE DOWNLOADS PAGE (/tools, tools.html + src/downloads/). NoaCG ships three things you
// install - NoaCG Bridge, the Companion module and the NoaCG CLI - and a visitor has to be able to
// find each from the landing page without knowing where to look (owner, 2026-09-23, 2026-11-04).
//
// Each its own channel (docs/BRIDGE.md §6): each card resolves ITS OWN artifact - the newest
// `bridge-v*` GitHub Release for the Bridge, the newest `companion-v*` one for the module, npm's
// `latest` for the CLI. The lookups are faked here at the network layer, because the subject is
// what the page does with each answer: filter by tag, link that release's file, and stay a working
// page when neither answers.

const RELEASES = 'https://api.github.com/repos/NoaCG/NoaCG-Studio/releases**';
const NPM_LATEST = 'https://registry.npmjs.org/@noacg/cli/latest';

const asset = (tag: string, name: string) => ({
  name,
  browser_download_url: `https://github.com/NoaCG/NoaCG-Studio/releases/download/${tag}/${name}`,
});

/** GitHub's answer, newest first, with the traps the filter exists for: a NEWER `cli-v*` Release
 *  (like the ones left from before the split), a newer Bridge PRERELEASE, and a draft. */
const releases = [
  { tag_name: 'cli-v0.9.0', html_url: 'https://github.com/r/cli-v0.9.0', draft: false, prerelease: false, published_at: '2026-09-30T00:00:00Z', assets: [] },
  { tag_name: 'bridge-v0.6.0-preview', html_url: 'https://github.com/r/preview', draft: false, prerelease: true, published_at: '2026-09-29T00:00:00Z', assets: [asset('bridge-v0.6.0-preview', 'NoaCG-Bridge.exe')] },
  { tag_name: 'bridge-v0.5.0', html_url: 'https://github.com/r/draft', draft: true, prerelease: false, published_at: null, assets: [asset('bridge-v0.5.0', 'NoaCG-Bridge.exe')] },
  {
    tag_name: 'bridge-v0.4.1',
    html_url: 'https://github.com/NoaCG/NoaCG-Studio/releases/tag/bridge-v0.4.1',
    draft: false,
    prerelease: false,
    published_at: '2026-09-23T11:29:06Z',
    assets: [asset('bridge-v0.4.1', 'NoaCG-Bridge.exe'), asset('bridge-v0.4.1', 'NoaCG-Bridge.exe.sha256')],
  },
  { tag_name: 'bridge-v0.4.0', html_url: 'https://github.com/r/0.4.0', draft: false, prerelease: false, published_at: '2026-09-23T07:47:44Z', assets: [asset('bridge-v0.4.0', 'NoaCG-Bridge.exe')] },
];

async function fakeChannels(page: Page, answer: 'ok' | 'down', answered: unknown[] = releases): Promise<void> {
  if (answer === 'down') {
    await page.route(RELEASES, (route) => route.abort('connectionrefused'));
    await page.route(NPM_LATEST, (route) => route.abort('connectionrefused'));
    return;
  }
  const cors = { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' };
  await page.route(RELEASES, (route) => route.fulfill({ status: 200, headers: cors, body: JSON.stringify(answered) }));
  // The CLI is AHEAD of the newest exe here on purpose: one version number, two channels, and a
  // CLI-only release ships no new Bridge. Each card must show its own artifact's version.
  await page.route(NPM_LATEST, (route) =>
    route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ name: '@noacg/cli', version: '0.4.2' }) }),
  );
}

test('the landing names the tools and links each download where it is introduced, plus its nav and footer', async ({ page }) => {
  await fakeChannels(page, 'down');
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto('/');
  await expect(page.locator('header nav a[href="/tools"]')).toBeVisible();
  await expect(page.locator('footer a[href="/tools"]')).toHaveCount(1);
  // The short landing has no separate downloads band: each tool's download sits in the section
  // that introduces it, so a visitor meets the link where the question comes up.
  const playout = page.locator('#playout');
  await expect(playout).toContainText('NoaCG Bridge');
  await expect(playout.locator('a[href="/tools#bridge"]')).toBeVisible();
  await expect(playout.locator('a[href="/tools#companion"]')).toBeVisible();
  const agents = page.locator('#agents');
  await expect(agents).toContainText('NoaCG CLI');
  await expect(agents.locator('a[href="/tools#cli"]')).toBeVisible();

  await page.locator('header nav a[href="/tools"]').click();
  await expect(page).toHaveURL(/\/tools$/);
  await expect(page.locator('h1')).toHaveText('Tools');
});

test('each card resolves its own channel: the newest bridge-v* exe, and npm latest for the CLI', async ({ page }) => {
  await fakeChannels(page, 'ok');
  await page.goto('/tools');
  const bridge = page.getByTestId('download-bridge');
  const cli = page.getByTestId('download-cli');

  // A newer cli-v* Release, a newer Bridge prerelease and a draft are all passed over.
  await expect(page.getByTestId('bridge-version')).toHaveText('0.4.1');
  await expect(bridge.getByTestId('bridge-download')).toHaveAttribute(
    'href',
    'https://github.com/NoaCG/NoaCG-Studio/releases/download/bridge-v0.4.1/NoaCG-Bridge.exe',
  );
  await expect(bridge.getByTestId('bridge-release-notes')).toHaveAttribute(
    'href',
    'https://github.com/NoaCG/NoaCG-Studio/releases/tag/bridge-v0.4.1',
  );
  // Two channels, two numbers - never one borrowed for the other.
  await expect(page.getByTestId('cli-version')).toHaveText('0.4.2');

  // What each tool is FOR, before anything about installing it.
  // One Bridge for every playout system (#1660): the card names them all.
  for (const system of ['CasparCG', 'vMix', 'OBS', 'OGraf server', 'Companion']) {
    await expect(bridge.getByTestId('bridge-systems')).toContainText(system);
  }
  await expect(bridge.getByTestId('bridge-not-needed')).toContainText('OBS, vMix');
  // One Bridge: the download. A command line here would run the Bridge inside the newest CLI,
  // which can be newer than the release the button offers.
  await expect(bridge.locator('pre')).toHaveCount(0);
  await expect(cli).toContainText('Claude Code');
  // The install lines are the distribution table's (docs/AGENT_CLI.md), each its own block, in
  // its agent's panel (scripts/agent-routes.test.mjs holds them to the table). Claude Code's is
  // the one-command form a session accepts since 2.1.275 (Codex has none). The MCP line and the
  // rest are in the docs' Reference, which the card links.
  for (const command of [
    '/plugin install noacg --marketplace NoaCG/NoaCG-Studio',
    'codex plugin marketplace add NoaCG/NoaCG-Studio --sparse .claude-plugin --sparse cli',
    'codex plugin add noacg@noacg-studio',
    'npm i -g @noacg/cli',
    'npx @noacg/cli login',
  ]) {
    await expect(cli.locator('pre', { hasText: command })).toHaveCount(1);
  }
  // The docs page's copy button rides along on every command block.
  await expect(cli.locator('.cmd-copy').first()).toBeVisible();
  await expect(cli.locator('a[href="/docs#agent-setup"]')).toBeVisible();
});

test('a Bridge release whose exe carries its version is the one offered, with its own checksum', async ({ page }) => {
  const versioned = {
    tag_name: 'bridge-v0.6.1',
    html_url: 'https://github.com/NoaCG/NoaCG-Studio/releases/tag/bridge-v0.6.1',
    draft: false,
    prerelease: false,
    published_at: '2026-10-05T09:00:00Z',
    assets: [asset('bridge-v0.6.1', 'NoaCG-Bridge-0.6.1.exe'), asset('bridge-v0.6.1', 'NoaCG-Bridge-0.6.1.exe.sha256')],
  };
  await fakeChannels(page, 'ok', [versioned, ...releases]);
  await page.goto('/tools');
  await expect(page.getByTestId('bridge-version')).toHaveText('0.6.1');
  const base = 'https://github.com/NoaCG/NoaCG-Studio/releases/download/bridge-v0.6.1';
  await expect(page.getByTestId('bridge-download')).toHaveAttribute('href', `${base}/NoaCG-Bridge-0.6.1.exe`);
  await expect(page.locator('[data-checksum="bridge"]')).toHaveAttribute('href', `${base}/NoaCG-Bridge-0.6.1.exe.sha256`);
});

test('with neither API answering the page still downloads the newest Bridge and reads "latest"', async ({ page }) => {
  await fakeChannels(page, 'down');
  await page.goto('/tools#bridge');
  await expect(page.getByTestId('bridge-download')).toHaveAttribute(
    'href',
    'https://github.com/NoaCG/NoaCG-Studio/releases/latest',
  );
  await expect(page.getByTestId('bridge-version')).toHaveText('latest');
  await expect(page.getByTestId('cli-version')).toHaveText('latest');
});

// THE COMPANION MODULE (issue #2068; .github/workflows/release-companion.yml). Its releases sit on
// the same page as the Bridge's and never take "latest", so it finds its own by tag, and neither
// card can be offered as the other.
const MODULE_BASE = 'https://github.com/NoaCG/NoaCG-Studio/releases/download/companion-v0.3.0';
const moduleRelease = (over: Record<string, unknown> = {}) => ({
  tag_name: 'companion-v0.3.0',
  html_url: 'https://github.com/NoaCG/NoaCG-Studio/releases/tag/companion-v0.3.0',
  draft: false,
  prerelease: false,
  published_at: '2026-11-04T09:00:00Z',
  assets: [asset('companion-v0.3.0', 'noacg-studio-0.3.0.tgz'), asset('companion-v0.3.0', 'noacg-studio-0.3.0.tgz.sha256')],
  ...over,
});

test('the module card offers the newest companion-v* package, and the Bridge card stays the Bridge', async ({ page }) => {
  await fakeChannels(page, 'ok', [
    moduleRelease({ tag_name: 'companion-v0.4.0-rc', prerelease: true, published_at: '2026-11-05T09:00:00Z' }),
    moduleRelease({ tag_name: 'companion-v0.3.1', draft: true, published_at: null }),
    moduleRelease(),
    moduleRelease({ tag_name: 'companion-v0.2.0', published_at: '2026-10-01T09:00:00Z', assets: [asset('companion-v0.2.0', 'noacg-studio-0.2.0.tgz')] }),
    ...releases,
  ]);
  await page.goto('/tools');
  await expect(page.locator('h1')).toHaveText('Tools');
  await expect(page.getByTestId('companion-version')).toHaveText('0.3.0');
  await expect(page.getByTestId('companion-download')).toHaveAttribute('href', `${MODULE_BASE}/noacg-studio-0.3.0.tgz`);
  await expect(page.locator('[data-checksum="companion"]')).toHaveAttribute('href', `${MODULE_BASE}/noacg-studio-0.3.0.tgz.sha256`);
  await expect(page.getByTestId('companion-release-notes')).toHaveAttribute('href', 'https://github.com/NoaCG/NoaCG-Studio/releases/tag/companion-v0.3.0');
  // A newer module release never takes the Bridge's place, on either side.
  await expect(page.getByTestId('bridge-version')).toHaveText('0.4.1');
  await expect(page.getByTestId('bridge-download')).toHaveAttribute('href', 'https://github.com/NoaCG/NoaCG-Studio/releases/download/bridge-v0.4.1/NoaCG-Bridge.exe');
  await expect(page.getByTestId('cli-version')).toHaveText('0.4.2');

  // The steps a first pairing follows, as the page and Companion name them, in a reader's order.
  await page.goto('/tools#companion-setup');
  await expect(page.locator('#companion-setup')).toBeInViewport();
  const steps = page.getByTestId('companion-steps').locator('li');
  await expect(steps).toHaveCount(4);
  await expect(steps.nth(0)).toContainText('Import module package');
  await expect(steps.nth(1)).toContainText('Stream Deck panel…');
  await expect(steps.nth(1)).toContainText('Pair a panel');
  await expect(steps.nth(2)).toContainText('Pairing code');
  await expect(page.getByTestId('companion-guide')).toHaveAttribute('href', /companion-module\/companion\/HELP\.md$/);
});

test('with no module release yet the card says so and offers no download, and the Bridge still works', async ({ page }) => {
  await fakeChannels(page, 'ok');
  await page.goto('/tools#companion');
  await expect(page.getByTestId('companion-version')).toHaveText('not released yet');
  await expect(page.getByTestId('companion-download')).toBeHidden();
  await expect(page.getByTestId('companion-release-notes')).toBeHidden();
  await expect(page.getByTestId('companion-steps')).toBeVisible();
  await expect(page.getByTestId('bridge-version')).toHaveText('0.4.1');
});

test('a full page of newer releases never claims the module has none: the card keeps its search link', async ({ page }) => {
  const newer = Array.from({ length: 100 }, (_, i) => ({ ...releases[3], tag_name: `bridge-v1.0.${i}`, published_at: `2026-12-01T00:${String(i % 60).padStart(2, '0')}:00Z` }));
  await fakeChannels(page, 'ok', newer);
  await page.goto('/tools#companion');
  await expect(page.getByTestId('bridge-version')).toHaveText(/^1\.0\./);
  await expect(page.getByTestId('companion-version')).toHaveText('latest');
  await expect(page.getByTestId('companion-download')).toHaveAttribute('href', 'https://github.com/NoaCG/NoaCG-Studio/releases?q=companion&expanded=true');
});

test('with GitHub not answering the module links its own releases, never the Bridge\'s latest', async ({ page }) => {
  await fakeChannels(page, 'down');
  await page.goto('/tools#companion');
  await expect(page.getByTestId('companion-version')).toHaveText('latest');
  const download = page.getByTestId('companion-download');
  await expect(download).toBeVisible();
  await expect(download).toHaveAttribute('href', 'https://github.com/NoaCG/NoaCG-Studio/releases?q=companion&expanded=true');
});

// THE CLI SHOWS WITHOUT SCROLLING (owner, 2026-12-13, #3407): on a wide screen its card is the top
// of the right column, beside the Bridge, with its heading and first step in the first viewport.
// On a phone the cards stack in the issue's order: Bridge, CLI, Companion module, SVG templates.
test('the CLI card sits beside the Bridge in the first viewport, and follows it on a phone', async ({ page }) => {
  await fakeChannels(page, 'down');
  const box = async (id: string) => (await page.getByTestId(id).boundingBox())!;
  for (const [width, height] of [[1280, 800], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    await page.goto('/tools');
    const [bridge, cli, companion] = [await box('download-bridge'), await box('download-cli'), await box('download-companion')];
    expect(cli.x, `beside the Bridge at ${width}`).toBeGreaterThan(bridge.x + bridge.width - 1);
    expect(cli.y, `level with the Bridge at ${width}`).toBe(bridge.y);
    expect(companion.x).toBe(cli.x);
    expect(companion.y).toBeGreaterThan(cli.y + cli.height - 1);
    const heading = (await page.getByTestId('download-cli').getByRole('heading', { level: 2 }).boundingBox())!;
    const firstStep = (await page.getByTestId('agent-steps-claude').locator('pre').first().boundingBox())!;
    for (const [what, b] of [['heading', heading], ['first step', firstStep]] as const) {
      expect(b.y, `${what} at ${width}x${height}`).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height, `${what} inside the first viewport at ${width}x${height}`).toBeLessThanOrEqual(height);
    }
  }

  await page.setViewportSize({ width: 390, height: 844 });
  const [bridge, cli, companion, svg] = [
    await box('download-bridge'), await box('download-cli'), await box('download-companion'), await box('download-svg-templates'),
  ];
  expect(cli.y).toBeGreaterThan(bridge.y + bridge.height - 1);
  expect(cli.y - (bridge.y + bridge.height)).toBeLessThan(40);
  expect(companion.y).toBeGreaterThan(cli.y + cli.height - 1);
  expect(svg.y).toBeGreaterThan(companion.y + companion.height - 1);
});

test('the Bridge card says which browsers work, and what to do about one that keeps asking', async ({ page }) => {
  await fakeChannels(page, 'down');
  await page.goto('/tools#browsers');
  const table = page.getByTestId('bridge-browsers');
  await expect(table).toBeVisible();
  // One verdict per row, in the order a reader decides: the best, the one that works, the one that cannot.
  const rows = table.locator('tr');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('Recommended');
  await expect(rows.nth(0)).toContainText('Chrome or Edge');
  await expect(rows.nth(1)).toContainText('Supported');
  await expect(rows.nth(1)).toContainText('Firefox');
  // Firefox's own words for the prompt, so a reader recognises it on screen.
  await expect(rows.nth(1)).toContainText('access other apps and services on this device');
  await expect(rows.nth(2)).toContainText('Not supported');
  await expect(rows.nth(2)).toContainText('Safari');
  // The repeated prompt on a machine that forgets everything has a named, durable fix.
  await expect(page.getByTestId('bridge-browsers-forget')).toContainText('forget site permissions');
  await expect(page.getByTestId('download-bridge')).toContainText('SkipDomains');
  await expect(page.getByTestId('download-bridge')).toContainText('LoopbackNetworkAccessAllowedForUrls');
});

test('one SVG templates card holds the library zip, and the zip matches the repo', async ({ page, request }) => {
  await fakeChannels(page, 'down');
  await page.goto(SVG_TEMPLATES_CARD_URL);
  const card = page.getByTestId('download-svg-templates');
  await expect(card).toBeVisible();
  // Files to edit, not a fourth tool: the heading still counts three tools, and there is one card.
  await expect(page.locator('h1')).toHaveText('Tools');
  await expect(page.locator('[data-testid^="download-svg"]')).toHaveCount(1);
  // One zip, no Examples set (svg-template-library AC-1).
  expect(TEMPLATE_LIBRARY_ZIP_URL).toBe(LIBRARY_ZIP_URL);
  await expect(card.locator('a[download]')).toHaveCount(1);
  await expect(card.getByTestId('svg-templates-download')).toHaveAttribute('href', TEMPLATE_LIBRARY_ZIP_URL);
  await expect(card.getByTestId('svg-templates-page')).toHaveAttribute('href', SVG_TEMPLATES_URL);
  await expect(card).not.toContainText(/example/i);
  // A card like the others: in the tool grid, as tall as its content, under the Bridge on a wide
  // window and last on a phone.
  // Both boxes in one read: the Bridge card grows as its version line resolves.
  const [bridge, box] = await page.evaluate(() => ['bridge', 'svg-templates'].map((id) => document.getElementById(id)!.getBoundingClientRect().toJSON() as DOMRect));
  expect(Math.abs(box.x - bridge.x), 'the SVG card shares the Bridge column').toBeLessThan(2);
  expect(box.top).toBeGreaterThanOrEqual(bridge.bottom);
  await page.setViewportSize({ width: 390, height: 800 });
  const tops = await page.locator('.dl-card').evaluateAll((cards) => cards.map((c) => [c.id, c.getBoundingClientRect().top] as const).sort((x, y) => x[1] - y[1]).map(([id]) => id));
  expect(tops.at(-1)).toBe('svg-templates');
  // The old examples card's address still lands on this card.
  await page.goto('/tools#svg-examples');
  await expect(page.locator('#svg-templates #svg-examples')).toHaveCount(1);

  // The build makes the zip from the folder: every file in it is the repo's own.
  const zip = await request.get(TEMPLATE_LIBRARY_ZIP_URL);
  expect(zip.status()).toBe(200);
  const bytes = await zip.body();
  // A zip starts with "PK": the server did not answer with the downloads page instead.
  expect(bytes.subarray(0, 2).toString('latin1')).toBe('PK');
  expect(bytes.length).toBeGreaterThan(100_000);
  const zipped = await JSZip.loadAsync(bytes);
  for (const file of ['README.md', 'CLOCKS.md', 'EDITABLE-CREDITS.md', ...INVENTORY.map((entry) => `SVG/${entry.slug}.svg`)]) {
    const inZip = await zipped.file(`${LIBRARY_ZIP}/${file}`)?.async('string');
    expect(inZip?.replace(/\r\n/g, '\n'), `${file} in the zip`).toBe(inRepo(file).toString('utf8').replace(/\r\n/g, '\n'));
  }
  expect(JSON.parse((await zipped.file(`${LIBRARY_ZIP}/library.json`)!.async('string')))).toEqual(INVENTORY);
  const natives = ['README.pdf', ...INVENTORY.flatMap((entry) => previews(entry).map((name) => `Previews/${name}.png`))];
  for (const entry of INVENTORY) if (existsSync(new URL(`../${LIBRARY_DIR}/Illustrator/${entry.slug}.ai`, import.meta.url))) natives.push(`Illustrator/${entry.slug}.ai`);
  // The navy Illustrator sources stay downloadable as legacy (D2).
  expect(natives.filter((file) => file.startsWith('Illustrator/')).length).toBeGreaterThan(15);
  for (const file of natives) {
    const native = zipped.file(`${LIBRARY_ZIP}/${file}`);
    expect(native, `${file} in the zip`).not.toBeNull();
    expect(await native!.async('nodebuffer'), `${file} is the repo's own`).toEqual(inRepo(file));
  }
});

test('the Template Library page shows every template by package and serves each file and package zip', async ({ page, request }) => {
  await page.goto(SVG_TEMPLATES_URL);
  await expect(page.locator('h1')).toBeVisible();
  // No user-facing Examples set: one library, grouped by use (AC-1).
  await expect(page.locator('main')).not.toContainText(/example/i);
  await expect(page.getByTestId('svg-library-zip')).toHaveAttribute('href', LIBRARY_ZIP_URL);
  const shown = new Set<string>();
  for (const pkg of SVG_PACKAGES) {
    const section = page.getByTestId(`svg-package-${pkg.id}`);
    const entries = INVENTORY.filter((entry) => isListed(entry) && entry.packages.includes(pkg.id));
    await expect(section.locator('.svg-tile')).toHaveCount(entries.length);
    await expect(section.getByTestId(`svg-package-${pkg.id}-zip`)).toHaveAttribute('href', packageZipUrl(pkg));
    const zip = await JSZip.loadAsync(await (await request.get(packageZipUrl(pkg))).body());
    const inZip = Object.keys(zip.files).filter((name) => name.includes('/SVG/') && !zip.files[name].dir).sort();
    expect(inZip, `${pkg.id} zip holds its templates`).toEqual(entries.map((entry) => `${packageZip(pkg)}/SVG/${entry.slug}.svg`).sort());
    for (const entry of entries) {
      shown.add(entry.slug);
      const tile = section.getByTestId(`svg-package-${pkg.id}-${entry.slug}`);
      const svg = await tile.locator('a[download]').getAttribute('href');
      const response = await request.get(svg!);
      expect(response.status(), `${entry.slug} SVG`).toBe(200);
      expect((await response.text()).replace(/\r\n/g, '\n'), `${entry.slug} is the source SVG`).toBe(inRepo(`SVG/${entry.slug}.svg`).toString('utf8').replace(/\r\n/g, '\n'));
      await expect(tile.locator('img')).toHaveCount(previews(entry).length);
    }
  }
  // An unlisted template is off the page; it is still served for its old addresses (svg-files.test.mjs).
  expect([...shown].sort(), 'every listed template sits in a package').toEqual(INVENTORY.filter(isListed).map((entry) => entry.slug).sort());
  // Every preview has loaded: a missing PNG would leave a tile with a broken picture. Each one is
  // decoded in turn: decoding every full-size preview at once (151 by TL5) made Chromium reject one
  // on a CI runner ("The source image cannot be decoded") though every file decodes on its own.
  await page.locator('.svg-tile img').evaluateAll(async (imgs) => {
    for (const img of imgs as HTMLImageElement[]) {
      img.loading = 'eager';
      await img.decode();
    }
  });
  expect(await page.locator('.svg-tile img').evaluateAll((imgs) => imgs.filter((img) => !(img as HTMLImageElement).naturalWidth).length)).toBe(0);
  // The old set anchors still land on the library.
  for (const anchor of ['examples', 'templates']) await expect(page.locator(`#${anchor}`)).toHaveCount(1);
  // The docs point here instead of listing the files.
  await page.goto('/docs#svg-layers');
  await expect(page.getByTestId('docs-svg-templates')).toHaveAttribute('href', SVG_TEMPLATES_URL);
});

test('the top bar is the landing top bar, with Tools as the current page', async ({ page }) => {
  await fakeChannels(page, 'down');
  await page.goto('/tools');
  await expect(page).toHaveTitle('NoaCG Bridge for CasparCG, vMix and OBS, Companion module and CLI - NoaCG Studio');
  const nav = page.locator('header.top nav');
  await expect(nav.locator('a')).toHaveText(["What's new", 'Docs', 'Status', 'Tools']);
  await expect(nav.locator('a[aria-current="page"]')).toHaveAttribute('href', '/tools');
});

// The page was /downloads until 2026-12-03 (vercel.json redirects it; the dev and preview servers
// read the same rule): an old link, its .html form and a card anchor still land on the card.
test('the old Downloads address still opens the page, at the card it names', async ({ page }) => {
  await fakeChannels(page, 'down');
  await page.goto('/downloads#companion');
  await expect(page).toHaveURL(/\/tools#companion$/);
  await expect(page.locator('h1')).toHaveText('Tools');
  await page.goto('/downloads.html');
  await expect(page).toHaveURL(/\/tools$/);
});

// THE BAR ON A PHONE (owner, 2026-12-03): every link stays, on a row under the logo, and
// Start creating stays beside the logo. Nothing hidden, nothing past the screen's edge.
for (const width of [320, 390]) {
  test(`at ${width}px the bar keeps every link and the button on screen`, async ({ page }) => {
    await fakeChannels(page, 'down');
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/tools');
    const links = page.locator('header.top nav a');
    await expect(links).toHaveText(["What's new", 'Docs', 'Status', 'Tools']);
    for (const a of [...(await links.all()), page.locator('header.top a.btn-amber')]) {
      await expect(a).toBeInViewport({ ratio: 1 });
    }
    const logo = await page.locator('header.top .wordmark').boundingBox();
    const button = await page.locator('header.top a.btn-amber').boundingBox();
    const tools = await page.locator('header.top nav a.prominent').boundingBox();
    expect(Math.abs(button!.y + button!.height / 2 - (logo!.y + logo!.height / 2))).toBeLessThan(12);
    expect(tools!.y).toBeGreaterThan(logo!.y + logo!.height);
    expect(tools!.x + tools!.width, "the row ends inside the page's margin").toBeLessThanOrEqual(button!.x + button!.width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });
}

// ONE WAY IN FOR EACH AGENT (#3407). The reader picks Claude Code, Codex or another agent and sees
// only its steps; with no pick, Claude Code. This works without JavaScript (radios and CSS). The
// prompt (docs/work-specs/agent-delivery/spec.md AC-2) is the Other route and one click from the
// others; it reads at every width and its Copy button puts the whole prompt on the clipboard.
for (const javaScriptEnabled of [true, false]) {
  test(`the CLI card shows only the picked agent's steps${javaScriptEnabled ? '' : ', with JavaScript off'}`, async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled });
    const page = await context.newPage();
    await fakeChannels(page, 'down');
    await page.goto('/tools#cli');
    const cli = page.getByTestId('download-cli');
    // Playwright's stability wait before a click needs page scripts, so with JavaScript off it
    // never settles, and a forced click can land while the page still moves. There the reader's
    // other native way is used: arrow keys move between the radios with no page script at all.
    const pick = async (label: string) => {
      if (javaScriptEnabled) return cli.getByText(label, { exact: true }).filter({ visible: true }).click();
      await page.locator('input.agent-pick:checked').focus();
      await page.keyboard.press('ArrowRight');
    };
    const only = async (id: string) => {
      for (const other of ['claude', 'codex', 'other']) {
        await expect(cli.getByTestId(`agent-steps-${other}`)).toBeVisible({ visible: other === id });
      }
    };
    await only('claude');
    await expect(cli.getByText('/plugin install noacg --marketplace NoaCG/NoaCG-Studio')).toBeVisible();
    await pick(AGENT_ROUTES[1].label);
    await only('codex');
    await expect(cli.getByText('codex plugin add noacg@noacg-studio')).toBeVisible();
    // From a plugin route, one click to the prompt (with the keyboard, the next radio).
    await pick(NO_INSTALL_LINE);
    await only('other');
    await expect(cli.getByTestId('agent-prompt')).toHaveText(AGENT_PROMPT);
    await expect(cli.getByTestId('cli-needs')).toContainText('Node.js 20 or newer, and Chrome or Edge');
    await context.close();
  });
}

test('the prompt copies whole and reads at every width', async ({ page, context }) => {
  await fakeChannels(page, 'down');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  // The CLI's README sends readers to /tools#cli-prompt: that address opens the Other panel.
  await page.goto('/tools#cli-prompt');
  const cli = page.getByTestId('download-cli');
  await expect(cli.getByTestId('agent-steps-other')).toBeVisible();
  const prompt = cli.getByTestId('agent-prompt');
  await expect(prompt).toHaveText(AGENT_PROMPT);

  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await prompt.scrollIntoViewIfNeeded();
    await expect(prompt, `the prompt at ${width}px`).toBeInViewport();
    // Prose wraps inside the block: no sideways scroll in it, and none on the page.
    const fit = await prompt.evaluate((el) => ({
      block: el.scrollWidth - el.clientWidth,
      page: document.documentElement.scrollWidth - window.innerWidth,
    }));
    expect(fit, `nothing scrolls sideways at ${width}px`).toEqual({ block: 0, page: 0 });
  }

  // src/docs/docs.ts wraps the block in `.cmd` and puts its Copy button beside it.
  const copy = prompt.locator('xpath=..').locator('.cmd-copy');
  await copy.click();
  await expect(copy).toHaveText('Copied');
  const clipboard = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipboard.trim()).toBe(AGENT_PROMPT);
});

// THE INSTALL LINES READ IN FULL (#1265). A card is half the page wide, so at 1440px the
// `/plugin install` line was longer than its block, scrolled sideways, and ran its end under the
// block's Copy button. Every command block on the page now wraps inside itself, clear of its
// button, at a desktop, a tablet and a phone width.
test('no command runs under its Copy button, and none scrolls sideways, at any width', async ({ page }) => {
  await fakeChannels(page, 'down');
  await page.goto('/tools#cli');
  const plugin = page.locator('.dl-card .cmd', { hasText: '/plugin install noacg' });
  await expect(plugin.locator('.cmd-copy')).toBeVisible();

  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const fit = await page.evaluate(() => {
      const clashes: string[] = [];
      for (const shell of Array.from(document.querySelectorAll<HTMLElement>('.dl-card .cmd'))) {
        const pre = shell.querySelector('pre');
        const text = shell.querySelector('pre code')?.getBoundingClientRect();
        const copy = shell.querySelector('.cmd-copy')?.getBoundingClientRect();
        if (!pre || !text || !copy) continue;
        const under = text.left < copy.right && copy.left < text.right && text.top < copy.bottom && copy.top < text.bottom;
        const scrolls = pre.scrollWidth > pre.clientWidth;
        if (under || scrolls) clashes.push(`${pre.innerText.slice(0, 40)}${under ? ' runs under its Copy' : ''}${scrolls ? ' scrolls' : ''}`);
      }
      return { clashes, page: document.documentElement.scrollWidth - window.innerWidth };
    });
    expect(fit, `at ${width}px`).toEqual({ clashes: [], page: 0 });
  }
  // The wrap is visual only: the plugin line is still one line of text, so it copies as one command.
  expect(await plugin.locator('pre').evaluate((pre) => pre.innerText.trim())).toBe(
    '/plugin install noacg --marketplace NoaCG/NoaCG-Studio',
  );
});
