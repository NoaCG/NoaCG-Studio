// covers: src/landing/**, index.html, obs-scoreboard.html, casparcg.html, sofie.html, src/site-chrome.css, scripts/site-nav.mjs
// focus
//
// The public docs home (docs.html + src/docs/, docs/AGENT_CLI.md's landing half).
// public/docs/ holds the screenshots docs.html embeds, and docs.spec.ts asserts they load;
// left unmapped, one regenerated picture escalated to the full suite plus the catalog gate
// (measured 2026-08-30). The landing spec rides along on the entry because the two pages
// cross-link: a docs section renamed out from under the landing's anchors is exactly the
// break neither page sees alone.
// covers: {docs.html,public/docs/**}
//
// The public Tools page (tools.html + src/downloads/): NoaCG Bridge, the Companion module
// and the NoaCG CLI.
// It borrows the docs stylesheet and copy buttons, and the landing links it from its nav, a band
// and its footer, so both of those specs ride along. The build makes the Template Library
// zip the page links (scripts/svg-files.mjs), and downloads.spec.ts fetches it.
// covers: {tools.html,src/downloads/**}
//
// What's new and the roadmap: two public pages the landing links, whose lists the build generates
// from docs/whats-new/ and docs/GOALS.md (scripts/whats-new.mjs, scripts/roadmap.mjs).
// covers: {changelog.html,scripts/changelog.mjs,whats-new.html,roadmap.html,docs/whats-new/**,docs/GOALS.md,scripts/whats-new.mjs,scripts/roadmap.mjs}
//
// The templates hub (/templates): every catalog design by category, its list generated from the
// catalog (scripts/catalog-pages.mjs renderTemplatesHub), with each design's preview picture.
// covers: {templates.html,src/hub/**,public/template-previews/**,scripts/catalog-pages.mjs,src/templates/contract.ts}

import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { bootstrapGraphic, openWorkingGraphicInEditor } from './_create';

// The public landing page lives at "/" (static, no React); the editor lives at "/app"
// (dev/preview: the app-clean-url Vite plugin; production: Vercel cleanUrls). Old share
// links that pointed at the root with a query keep working via the landing's redirect shim.

test('root shows the landing page, not the editor', async ({ page }) => {
  await page.goto('/');
  // One headline on both surfaces: the wizard's first screen repeats it word for word
  // (e2e/wizard-entry-fit.spec.ts pins the wizard's side).
  await expect(page.locator('h1')).toHaveText(/^\s*Create live graphics\.\s+Run the show\.\s*$/);
  // The lede tells the whole story on the first screen: the ways in, your agent included, and the roads to air.
  const lede = page.locator('.hero .lede');
  for (const phrase of ['template', 'SVG', 'AI agent', 'OBS', 'CasparCG', 'browser source']) {
    await expect(lede).toContainText(phrase);
  }
  await expect(page.locator('.hero').getByRole('link', { name: /GitHub/ })).toHaveAttribute(
    'href', 'https://github.com/NoaCG/NoaCG-Studio',
  );
  // Every "Start creating" call to action lands on the CREATION WIZARD (`#/new`), not on
  // whatever document happened to be open last. Arriving from the marketing page means
  // "I want to make something"; dropping a returning visitor straight into an old project
  // answers a question they did not ask. The wizard's own Entry step is where continuing
  // existing work is offered, so nothing is lost by starting there.
  const ctas = page.locator('a.btn-amber[href^="/app"]');
  await expect(ctas).not.toHaveCount(0);
  for (const cta of await ctas.all()) {
    await expect(cta).toHaveAttribute('href', '/app#/new');
  }
  // The editor itself did not mount here.
  await expect(page.locator('.wz-modal')).toHaveCount(0);
  await expect(page.locator('#root')).toHaveCount(0);
});

test('the editor lives at /app (clean URL, dev parity with production)', async ({ page }) => {
  await page.goto('/app');
  await expect(page.locator('.wz-modal')).toBeVisible();
});

test('the landing CTA opens the wizard without discarding work in progress', async ({ page }) => {
  await bootstrapGraphic(page, 'Hairline');
  await openWorkingGraphicInEditor(page);
  const source = () => page.evaluate(async () =>
    (await __noacgImport('/src/store/templateStore.ts')).useTemplateStore.getState().template);
  const before = await source();
  await page.goto('/');
  await page.getByRole('link', { name: /Start creating/i }).first().click();
  await expect(page.getByTestId('creation-wizard')).toBeVisible();
  await page.locator('.wz-header .gallery-close').click();
  await expect(page.getByTestId('creation-wizard')).toHaveCount(0);
  await expect(page.getByTestId('home-page')).toBeVisible();
  await openWorkingGraphicInEditor(page);
  expect(await source()).toEqual(before);
});

test('the landing reads create first, then play or export', async ({ page }) => {
  // The page's job is that a stranger understands NoaCG in about thirty seconds, in the product's
  // own order (owner, 2026-09-28): first make graphics, then choose how to play or export them.
  // A capability nobody can discover does not exist, and a claim that runs ahead of
  // docs/GOALS.md outcomes 5 and 6 is not allowed on the page.
  await page.goto('/');

  // Free and open source in the hero, with the licence named further down.
  await expect(page.locator('.hero')).toContainText(/free (?:and|&) open source/i);
  await expect(page.locator('#free')).toContainText('AGPL-3.0');

  // What your agent does for a whole show, then step 1 and step 2. The bar links pages, not these sections
  // (owner, 2026-12-03: the landing is short enough to scroll).
  const sections = page.locator('main > section');
  await expect(sections.nth(0)).toHaveAttribute('id', 'agent');
  await expect(sections.nth(1)).toHaveAttribute('id', 'start');
  await expect(sections.nth(2)).toHaveAttribute('id', 'playout');
  await expect(page.locator('header nav a[href^="#"]')).toHaveCount(0);

  // The agent section: three things it does, a real capture that loads, and the way to set one up.
  const agent = page.locator('#agent');
  await expect(page.locator('.hero a[href="#agent"]')).toHaveCount(1);
  await expect(agent.locator('.asks > li')).toHaveCount(3);
  await expect(agent).toContainText('Allow on air');
  const agentShot = agent.locator('.agent-shot img');
  await agentShot.scrollIntoViewIfNeeded();
  await expect.poll(() => agentShot.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBe(2160);
  await expect(agent.locator('a[href="/agents"]')).toHaveCount(1);

  // Create: the three ways, in the wizard's card order - a template, your own SVGs, your agent.
  const ways = page.locator('#start .way');
  await expect(ways).toHaveCount(3);
  await expect(ways.nth(0)).toHaveAttribute('id', 'templates');
  await expect(ways.nth(0).getByRole('link', { name: 'Browse templates' })).toHaveAttribute('href', '/app#/new/step/browse');
  await expect(ways.nth(1)).toHaveAttribute('id', 'artwork');
  await expect(ways.nth(2)).toHaveAttribute('id', 'agents');
  const agents = page.locator('#agents');
  await expect(agents).toContainText('Claude Code');
  await expect(agents).toContainText('Codex');
  await expect(agents).toContainText('NoaCG plugin');
  await expect(agents).toContainText('NoaCG CLI');
  await expect(agents.locator('a[href="/docs#agent-install"]')).toHaveCount(1);
  await expect(agents.locator('a[href="/agents"]')).toHaveCount(1);
  const artwork = page.locator('#artwork');
  await expect(artwork).toContainText('SVG');
  await expect(artwork.locator('a[href="/docs#svg"]')).toHaveCount(1);

  // Play or export: exactly three routes - NoaCG Playout with the Bridge to CasparCG, OBS and
  // browser sources, export packages - and no route wears a "proven" badge. The untested
  // export targets are said to be untested; the Bridge's download is linked.
  const playout = page.locator('#playout');
  const routes = playout.locator('.route');
  await expect(routes).toHaveCount(3);
  await expect(routes.nth(0)).toContainText('NoaCG Bridge');
  await expect(routes.nth(0)).toContainText('CasparCG');
  await expect(routes.nth(1)).toContainText('browser source');
  // OBS has its place: the output as a browser source, and the control panel in an OBS dock.
  await expect(routes.nth(1)).toContainText('OBS');
  await expect(routes.nth(1)).toContainText('Custom Browser Dock');
  // ...with a real OBS capture, which has to load rather than leave a broken frame.
  const obsShot = playout.locator('.obs-shot img');
  await obsShot.scrollIntoViewIfNeeded();
  await expect.poll(() => obsShot.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBe(1438);
  await expect(routes.nth(1).locator('a[href="/docs#obs"]')).toHaveCount(1);
  await expect(routes.nth(2).locator('a[href="/docs#vmix"]')).toHaveCount(1);
  await expect(routes.nth(2)).toContainText('Export');
  await expect(routes.nth(2)).toContainText('not yet tested');
  await expect(playout).not.toContainText(/proven/i);
  await expect(playout.locator('a[href="/tools#bridge"]')).toHaveCount(1);

  const contribute = page.locator('#free');
  const repo = 'https://github.com/NoaCG/NoaCG-Studio';
  await expect(contribute.getByRole('link', { name: 'See what to check' })).toHaveAttribute(
    'href', `${repo}/blob/main/CONTRIBUTING.md#test-playout`,
  );
  await expect(contribute.getByRole('link', { name: 'Pick an issue' })).toHaveAttribute(
    'href', `${repo}/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22`,
  );
  await expect(contribute.getByRole('link', { name: 'everyone who contributes' })).toHaveAttribute(
    'href', `${repo}/blob/main/docs/CONTRIBUTORS.md`,
  );
  await expect(contribute.locator('a[href="mailto:contact.noacg@gmail.com"]')).toHaveCount(1);

  // OGraf has its own section, linking the starters page. Everything it names is built, playing
  // other tools' packages included, with how far that is tested; a card for something that is not
  // would have to say so. Nothing in it may say the Bridge carries OGraf graphics.
  const ograf = page.locator('#ograf');
  await expect(ograf.locator('a[href="/ograf"]')).toHaveCount(1);
  await expect(ograf.locator('.feat', { hasText: 'Play OGraf packages from elsewhere' })).toContainText('Tested with packages in the shapes other tools write.');
  await expect(ograf.locator('.feat')).toHaveCount(3);
  await expect(ograf).not.toContainText('Not built yet');
  await expect(ograf).not.toContainText('Bridge');

  // The docs home and the Tools page are reachable from the page chrome.
  await expect(page.locator('header nav a[href="/docs"]')).toHaveCount(1);
  await expect(page.locator('footer a[href="/docs"]')).toHaveCount(1);
  await expect(page.locator('footer a[href="/tools"]')).toHaveCount(1);
});

test('the pages and anchors the landing links to exist', async ({ page }) => {
  // A link to a renamed anchor fails silently: the page opens at its top and nobody notices.
  // The first two are the landing's own old section anchors, still linked from /docs.
  for (const [path, anchor] of [
    ['/', 'live'],
    ['/', 'how'],
    ['/tools', 'bridge'],
    ['/tools', 'companion'],
    ['/tools', 'cli'],
    ['/docs', 'agent-install'],
    ['/docs', 'svg'],
    ['/docs', 'dashboard'],
    ['/docs', 'obs'],
    ['/docs', 'vmix'],
    ['/', 'free'],
  ]) {
    const response = await page.goto(path);
    expect(response?.ok(), path).toBe(true);
    await expect(page.locator(`[id="${anchor}"]`).first(), `${path}#${anchor}`).toBeAttached();
  }
});

// The hub is how a reader, and a search engine, reaches each template page: the landing leads to
// it, and it lists every design under its category with its own picture.
test('the landing leads to the templates hub, which lists each design with its picture', async ({ page }) => {
  await page.goto('/');
  await page.locator('a[href="/templates"]').first().click();
  await expect(page).toHaveURL(/\/templates$/);
  const hub = page.getByTestId('templates-hub');
  await expect(hub.locator('section#lower-third h2')).toHaveText('Lower thirds');
  const cards = hub.locator('.hub-grid a[href^="/templates/"]');
  expect(await cards.count()).toBeGreaterThan(100);
  // Every category the nav names is a section on the page.
  for (const href of await hub.locator('.hub-nav a').evaluateAll((as) => as.map((a) => a.getAttribute('href')))) {
    await expect(hub.locator(`section[id="${href!.slice(1)}"]`)).toHaveCount(1);
  }
  const first = cards.first().locator('img');
  await first.scrollIntoViewIfNeeded();
  await expect.poll(() => first.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBe(1200);
  expect(await first.getAttribute('src')).toMatch(/^\/template-previews\/[^/]+\.jpg$/);
});

// The host refuses requests that come too fast, so the hub asks only for the pictures near the
// screen, and a refused one is asked for again (src/hub/template-pictures.js).
test('the templates hub asks for the pictures near the screen, and a refused one comes back', async ({ page }) => {
  const asked: string[] = [];
  let refusing = true;
  await page.route('**/template-previews/*.jpg', (route) => {
    asked.push(new URL(route.request().url()).pathname);
    return refusing ? route.fulfill({ status: 403, contentType: 'text/html', body: 'refused' }) : route.fallback();
  });
  const seen = () =>
    page.locator('.hub-grid img').evaluateAll((all) => {
      const onScreen = (all as HTMLImageElement[]).filter((img) => {
        const box = img.getBoundingClientRect();
        return box.bottom > 0 && box.top < window.innerHeight;
      });
      return { on: onScreen.length, loaded: onScreen.filter((img) => img.naturalWidth === 1200).length };
    });
  await page.goto('/templates#corner-bug');
  // Refused: a handful at first, then one more after a pause rather than the whole screen again.
  await expect.poll(() => asked.length).toBeGreaterThan(6);
  expect(asked.length).toBeLessThan(10);
  expect((await seen()).loaded).toBe(0);
  refusing = false;
  await expect.poll(async () => { const { on, loaded } = await seen(); return on > 0 && on === loaded; }, { timeout: 15_000 }).toBe(true);
  // The browser's own lazy loading asked for over a hundred here.
  expect(new Set(asked).size).toBeLessThan(60);
});

// The template pages are written after the build this suite runs on (scripts/prerender.mjs), so the
// page here is a stand-in: the loader, then a picture the page asks for itself.
test('the large picture of a template page comes back after a refusal', async ({ page }) => {
  const loader = readFileSync('src/hub/template-pictures.js', 'utf8');
  await page.route('**/templates/stand-in', (route) =>
    route.fulfill({ contentType: 'text/html', body: `<!DOCTYPE html><script>${loader}</script><img class="shot" src="/template-previews/sb08.jpg" width="1200" height="630" />` }));
  let refusals = 0;
  await page.route('**/template-previews/*.jpg', (route) =>
    refusals++ < 2 ? route.fulfill({ status: 403, contentType: 'text/html', body: 'refused' }) : route.fallback());
  await page.goto('/templates/stand-in');
  await expect.poll(() => page.locator('img.shot').evaluate((img: HTMLImageElement) => img.naturalWidth), { timeout: 15_000 }).toBe(1200);
});

test('the OBS scoreboard guide opens Club Scorebug on Fields and ends with optional dock help', async ({ page }) => {
  await page.goto('/templates#scoreboard');
  await page.locator('#scoreboard a[href="/obs-scoreboard"]').click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Add a free, editable scoreboard to OBS');
  await expect(page.locator('.doc-body > :last-child')).toHaveId('dock');
  await expect(page.locator('main')).not.toContainText('We haven’t verified these steps on the public service');
  await expect(page.locator('#publish code')).toHaveText('/output?production=');
  await expect(page.locator('#browser')).toContainText('Add a new Browser');
  await expect(page.locator('#dock code')).toHaveText('/app#/dock');
  await expect(page.locator('#score')).toContainText('Ready for playout');
  await expect(page.locator('main')).not.toContainText(/export|rehears|offline/i);
  await expect(page.locator('.score-intro .account')).toContainText('Use a free account to play out in OBS');
  await expect(page.locator('.score-intro a:has(img)')).toHaveAttribute('href', '/app#/new/sb08');
  await page.locator('#blank summary').click();
  await expect(page.locator('#blank')).toContainText('Nothing on air');
  const template = page.getByRole('link', { name: 'Open Club Scorebug in NoaCG Studio' });
  await expect(template).toHaveAttribute('href', '/app#/new/sb08');
  const opened = page.waitForEvent('popup');
  await template.click();
  const editor = await opened;
  await expect(editor.getByTestId('creation-wizard')).toBeVisible();
  await expect(editor.locator('.wz-dot.active')).toHaveText(/Fields/);
  await expect(editor.locator('.wz-title-doc')).toContainText('Club Scorebug');
});

test('both OBS and Scoreboard docs lead to the guide and keep file setup in Docs', async ({ page }) => {
  await page.goto('/docs#scoreboards');
  await expect(page.locator('#scoreboards a[href="/obs-scoreboard"]')).toBeVisible();
  await page.goto('/docs#obs');
  await expect(page.locator('#obs + p a[href="/obs-scoreboard"]')).toBeVisible();
  await expect(page.locator('a[href="/obs-scoreboard#offline"]')).toHaveCount(0);
  const local = page.locator('p').filter({ hasText: 'The Windows and Mac launchers are unverified for Club Scorebug' });
  await expect(local).toBeVisible();
  await expect(local).toContainText('A file opened directly from disk won’t receive those changes');
});

// No public page scrolls sideways, from the smallest phone to a desktop. One long word was enough
// to break it: a browser policy name in the Downloads page's body pushed the page 16px past a
// 320px screen. The eight pages share the site's chrome, so one sweep holds them all.
const PUBLIC_PAGES = ['/', '/docs', '/tools', '/casparcg', '/sofie', '/obs-scoreboard', '/compare', '/compare/spx-graphics', '/compare/ograf-studio', '/compare/loopic', '/compare/singular-live', '/compare/h2r-graphics', '/ograf', '/templates', '/privacy', '/terms', '/roadmap', '/whats-new', '/changelog'];
for (const width of [320, 375, 860, 1280]) {
  test(`every public page fits ${width}px without scrolling sideways`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    for (const path of PUBLIC_PAGES) {
      const response = await page.goto(path);
      expect(response?.ok(), path).toBe(true);
      await page.evaluate(() => document.fonts.ready);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${path} at ${width}px`).toBeLessThanOrEqual(0);
    }
  });
}

// The OBS capture is a whole OBS window. On a desktop it shows whole; on a phone it would be too
// small to read, so its frame closes in on the preview's lower third and the NoaCG dock.
test('the OBS capture shows whole on a desktop and closes in on a phone', async ({ page }) => {
  const scale = () =>
    page.locator('.obs-frame').evaluate((frame) => {
      const img = frame.querySelector('img') as HTMLImageElement;
      return img.getBoundingClientRect().width / frame.getBoundingClientRect().width;
    });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  expect(await scale()).toBeCloseTo(1, 2);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await scale()).toBeGreaterThan(1.25);
  await expect(page.locator('.obs-frame')).toBeVisible();
});

// The landing's What's new section and the two pages are generated at build from notes in the
// repository, so the assertions are about their shape, never their words: an update a week from
// now must pass this as written today. An update may open with a short post (headline, picture, text,
// link) above its list, which What's new then folds and the landing leaves out. The lists are plain (a
// heading per topic, its bullets beneath, no cards), and an update names only the three topics, in this order.
const TOPICS = ['Playout and Bridge', 'Editor and templates', 'AI workflows'];
const inTopicOrder = (names: string[]) =>
  names.every((n) => TOPICS.includes(n)) && names.every((n, i) => i === 0 || TOPICS.indexOf(n) > TOPICS.indexOf(names[i - 1]));

for (const [width, height] of [
  [1280, 900],
  [390, 844],
]) {
  test(`What's new and the roadmap are on the landing, linked, generated and fit the screen at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

    await page.goto('/');
    await expect(page.locator('footer a[href="/whats-new"]')).toHaveCount(1);
    // The landing's section: the newest update under its date, then the roadmap's Now items,
    // each a heading with its bullets, and links to both pages.
    const section = page.locator('#updates');
    await expect(section.locator('h2')).toHaveText("What moved, and what comes next.");
    const rows = section.locator('.up-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0).locator('.up-label h3')).toHaveText('Latest update');
    await expect(rows.nth(0).locator('.up-when time')).toHaveAttribute('datetime', /^\d{4}-\d{2}-\d{2}$/);
    const landingLatest = await rows.nth(0).locator('h4').allTextContents();
    expect(landingLatest.length).toBeGreaterThan(0);
    const latestIsPost = (await rows.nth(0).locator('.up-post').count()) > 0;
    if (!latestIsPost) expect(inTopicOrder(landingLatest)).toBe(true);
    // A post's picture keeps its place while it loads, so nothing under it jumps.
    if (latestIsPost) await expect(rows.nth(0).locator('.up-picture')).toHaveAttribute('height', /^\d+$/);
    await expect(rows.nth(1).locator('.up-label h3')).toHaveText('Now on the roadmap');
    expect(await rows.nth(1).locator('.up-topic h4').count()).toBeGreaterThan(0);
    expect(await rows.nth(1).locator('.up-topic li').count()).toBe(await rows.nth(1).locator('.up-topic').count());
    const content = await page.content();
    expect(content).not.toContain('whats-new:latest');
    expect(content).not.toContain('roadmap:now');
    await section.locator('.up-more a[href="/roadmap"]').scrollIntoViewIfNeeded();
    await expect(section.locator('.up-more a[href="/roadmap"]')).toBeVisible();
    await expect(rows.nth(1).locator('.up-topic li').last()).toBeVisible();
    expect(await fits()).toBe(true);

    await section.locator('.up-more a[href="/whats-new"]').click();
    await expect(page).toHaveURL(/\/whats-new$/);
    await expect(page.locator('h1')).toHaveText("What changed in NoaCG");
    const updates = page.locator('.wn-update');
    expect(await updates.count()).toBeGreaterThan(0);
    // Newest first, each headed by its date, its topics in the fixed order.
    const dates = await updates.locator('.up-when time').evaluateAll((els) => els.map((e) => e.getAttribute('datetime') ?? ''));
    expect(dates.every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))).toBe(true);
    expect([...dates].sort().reverse()).toEqual(dates);
    for (const update of await updates.all()) {
      const topics = await update.locator('.up-topic h3').allTextContents();
      expect(topics.length).toBeGreaterThan(0);
      expect(inTopicOrder(topics)).toBe(true);
    }
    // The newest update is the one the landing showed: its post, with the list folded, or its list.
    expect(await updates.first().locator(latestIsPost ? 'h2' : '.up-topic h3').allTextContents()).toEqual(landingLatest);
    const newestItem = updates.first().locator('.up-topic li').first();
    if (latestIsPost) {
      await expect(newestItem).toBeHidden();
      await updates.first().locator('.up-all summary').click();
    }
    await expect(newestItem).toBeVisible();
    for (const picture of await updates.locator('.up-picture').all()) {
      await picture.scrollIntoViewIfNeeded();
      await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBeGreaterThan(0);
    }
    expect(await page.content()).not.toContain('whats-new:updates');
    expect(await fits()).toBe(true);

    await page.locator('.doc-hero a[href="/roadmap"]').click();
    await expect(page).toHaveURL(/\/roadmap$/);
    await expect(page.locator('h1')).toHaveText('Where NoaCG is going');
    // Now, next and later, in that order, each a plain list holding at least one item from GOALS.
    await expect(page.locator('.rm-col')).toHaveCount(3);
    const columns = await page.locator('.rm-col').evaluateAll((els) => els.map((e) => e.id));
    expect(columns).toEqual(['now', 'next', 'later']);
    for (const id of columns) expect(await page.locator(`#${id} .up-topic`).count()).toBeGreaterThan(0);
    await expect(page.locator('#now .up-topic li').first()).toBeVisible();
    expect(await page.content()).not.toContain('roadmap:columns');
    await expect(page.locator('.doc-hero a[href="/whats-new"]')).toHaveCount(1);
    expect(await fits()).toBe(true);
  });
}

test('old root share links redirect into the app with their query intact', async ({ page }) => {
  await page.goto('/?chat=my-show');
  await page.waitForURL('**/app?chat=my-show');
  await page.goto('/?template=some-slug');
  await page.waitForURL('**/app?template=some-slug');
});

// A PASSWORD-RESET LINK THAT LANDS HERE IS THE OWNER'S 2026-09-04 BUG
// (https://github.com/NoaCG/NoaCG-Studio/blob/01f6cfd26c21be5205177e7f2b540c7fb06f9bb4/docs/backlog/password-reset-link-lands-nowhere.md): the mail arrived, the link opened this
// page, and there was nowhere to set a password - because Supabase falls back to the Site URL
// when its redirect allow-list does not cover the URL we asked for, and this page runs no
// Supabase client. The forward makes that failure impossible rather than one config line away,
// so it is pinned here even though the allow-list is currently right.
test('a password-reset link that lands on the landing page is forwarded into the app', async ({ page }) => {
  await page.goto('/#access_token=not-a-real-token&expires_in=3600&token_type=bearer&type=recovery');
  await page.waitForURL('**/app?recovery=1#*type=recovery*');
  // The token itself survived the trip - forwarding to a route that has lost it would be the
  // same bug with a different address.
  expect(new URL(page.url()).hash).toContain('access_token=not-a-real-token');
});
