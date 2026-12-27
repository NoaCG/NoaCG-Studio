// covers: src/docs/**
//
// The public docs home (docs.html + src/docs/, docs/AGENT_CLI.md's landing half).
// public/docs/ holds the screenshots docs.html embeds, and docs.spec.ts asserts they load;
// left unmapped, one regenerated picture escalated to the full suite plus the catalog gate
// (measured 2026-08-30). The landing spec rides along on the entry because the two pages
// cross-link: a docs section renamed out from under the landing's anchors is exactly the
// break neither page sees alone.
// covers: {docs.html,public/docs/**}
//
// "Use NoaCG with your agent" (agents.html): the docs stylesheet, copy buttons and agent routes.
// covers: agents.html
//
// The public Tools page (tools.html + src/downloads/): NoaCG Bridge, the Companion module
// and the NoaCG CLI.
// It borrows the docs stylesheet and copy buttons, and the landing links it from its nav, a band
// and its footer, so both of those specs ride along. The build makes the Template Library
// zip the page links (scripts/svg-files.mjs), and downloads.spec.ts fetches it.
// covers: {tools.html,src/downloads/**}
//
// The coding-agent routes and prompt both pages render at build (src/docs/agentRoutes.ts,
// scripts/agent-prompt.mjs).
// covers: scripts/agent-prompt.mjs, src/docs/agentRoutes.ts
//
// The public docs home: the guides students and operators follow to get on air at all.
// focus

import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { AGENT_PROMPT } from '../scripts/agent-prompt.mjs';
import { AGENT_ROUTES } from '../src/docs/agentRoutes';

// The public docs home lives at /docs (docs.html - static, indexed, no React; the tenth MPA
// entry). Dev/preview serve the clean URL through the app-clean-url Vite plugin, production
// through Vercel cleanUrls, so this spec walking `/docs` is what keeps the route real in
// both worlds. Content assertions pin the load-bearing lines of each guide: the page's whole
// job is that a beginner can follow them cold, and a guide that silently lost its command or
// its honesty note is a broken promise, not a styling bug.

test('/docs serves the static docs home, not the app', async ({ page }) => {
  await page.goto('/docs');
  await expect(page.locator('h1')).toContainText('Guides');
  // Static page: no React mount points, no wizard.
  await expect(page.locator('#root')).toHaveCount(0);
  await expect(page.locator('.wz-modal')).toHaveCount(0);
  // Public and indexed: a noindex here would silently delist the whole surface.
  await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
});

test('the top bar is the landing top bar, with a readable button', async ({ page }) => {
  await page.goto('/docs');
  const nav = page.locator('header.top nav');
  await expect(nav.locator('a')).toHaveText(["What's new", 'Docs', 'Status', 'Products']);
  await expect(nav.locator('a[aria-current="page"]')).toHaveAttribute('href', '/docs');
  // The header's link colour once outranked the button's own, which painted the label grey on
  // amber. The label has to stay the landing's near-black.
  const button = page.locator('header.top a.btn-amber');
  await expect(button).toHaveAttribute('href', '/app#/new');
  await expect(button).toHaveCSS('color', 'rgb(20, 16, 10)');
});

test('every section-nav link points at a section that exists', async ({ page }) => {
  await page.goto('/docs');
  const links = page.locator('.doc-nav a[href^="#"]');
  const count = await links.count();
  expect(count).toBeGreaterThanOrEqual(8);
  for (let i = 0; i < count; i++) {
    const href = await links.nth(i).getAttribute('href');
    await expect(page.locator(`section[id="${href!.slice(1)}"]`)).toHaveCount(1);
  }
});

// "Only the most important information on the left" (owner, 2026-08-26): a newcomer's first view
// of the nav is the five topic heads, and a topic's pages unfold when it is being read or its
// toggle is pressed. Every page stays one click away, and without the module every link shows.
const TOPICS = ['Getting started', 'Make a graphic', 'Put it on air', 'Run the show', 'AI agents & the CLI'];

// ONE GUIDE AT A TIME (owner, 2026-11-21: the page "feels like there's so much text"). Every
// section the nav links is a page, and docs.ts shows the one the address names. Open a page the
// way a reader does, by its link's address, and wait for the nav to highlight it.
async function openPage(page: Page, id: string) {
  await page.evaluate((id) => { location.hash = id; }, id);
  await expect(page.locator(`.doc-nav a[href="#${id}"]`)).toHaveClass(/is-active/);
}

// Every page, in the nav's order: what a check that used to read the whole document walks now.
async function pageIds(page: Page) {
  return page.locator('.doc-nav a[href^="#"]').evaluateAll((links) => links.map((a) => (a as HTMLAnchorElement).hash.slice(1)));
}

test('the section nav opens on five topics and unfolds the one being read', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/docs');
  const nav = page.locator('.doc-nav');
  await expect(nav.locator('a:visible')).toHaveText(TOPICS);
  await expect(nav.locator('a[href="#quiz"]')).toBeHidden();

  // Reading a type page unfolds its topic and highlights the page, and only that topic is open.
  await openPage(page, 'quiz');
  await expect(nav.locator('a[href="#quiz"]')).toBeVisible();
  await expect(nav.locator('a[href="#teams"]')).toBeHidden();

  // A folded topic opens on its toggle without moving the page.
  const show = nav.locator('.doc-nav-topic', { has: page.locator('a[href="#dashboard"]') });
  await show.locator('.doc-nav-toggle').click();
  await expect(show.locator('.doc-nav-toggle')).toHaveAttribute('aria-expanded', 'true');
  await expect(nav.locator('a[href="#teams"]')).toBeVisible();
  await expect(page.locator('#quiz')).toBeVisible();

  // Going on into the next topic moves the fold with the reader.
  await openPage(page, 'dashboard');
  await expect(show).toHaveClass(/is-current/);
  await expect(nav.locator('a[href="#teams"]')).toBeVisible();
  await expect(nav.locator('a[href="#quiz"]')).toBeHidden();
});

test('one guide shows at a time, and every address still reaches its text', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/docs');
  // The first view is the page head and Getting started, and nothing else.
  await expect(page.locator('.doc-hero')).toBeVisible();
  await expect(page.locator('#getting-started')).toBeVisible();
  await expect(page.locator('#casparcg')).toBeHidden();
  await expect(page.locator('.doc-pager a')).toHaveText(['NextGraphics']);

  // A page of the Graphics topic shows alone: not the topic's opening text, not its neighbours.
  await openPage(page, 'quiz');
  await expect(page.locator('#quiz h3.doc-kind')).toBeInViewport();
  await expect(page.locator('.doc-hero')).toBeHidden();
  await expect(page.locator('#graphics > div').first()).toBeHidden();
  await expect(page.locator('#scoreboards')).toBeHidden();
  // Previous and Next follow the nav's order.
  await expect(page.locator('.doc-pager a')).toHaveText(['PreviousScoreboard', 'NextLive vote']);
  await page.locator('.doc-pager a.next').click();
  await expect(page).toHaveURL(/\/docs#svg-vote$/);
  await expect(page.locator('#svg-vote')).toBeVisible();
  await expect(page.locator('#quiz')).toBeHidden();

  // An address INSIDE a page opens that page and lands on the heading. These are the ids the
  // app, the landing and pull requests link to, so each must survive the paging.
  for (const [id, holder] of [['casparcg-connect', 'casparcg'], ['data-api', 'data'], ['example-vote', 'data-example'], ['agent-setup', 'claude-code']]) {
    await page.goto('about:blank');
    await page.goto(`/docs#${id}`);
    await expect(page.locator(`[id="${id}"]`)).toBeInViewport();
    await expect(page.locator(`.doc-nav a[href="#${holder}"]`)).toHaveClass(/is-active/);
  }
  // The topic's own address is its opening text.
  await page.goto('about:blank');
  await page.goto('/docs#graphics');
  await expect(page.locator('#graphics .doc-kinds')).toBeVisible();
  await expect(page.locator('#first-graphic')).toBeHidden();
});

test('on a phone the nav above the text stays five topics and unfolds only on a tap', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/docs');
  const nav = page.locator('.doc-nav');
  await expect(nav.locator('a:visible')).toHaveText(TOPICS);
  // A deep link still lands on its section: the nav above it folds before the page scrolls
  // there, and does not unfold behind the reader and push the text away.
  const deep = await page.context().newPage();
  await deep.setViewportSize({ width: 390, height: 844 });
  await deep.goto('/docs#quiz');
  await expect(deep.locator('.doc-nav a[href="#quiz"]')).toHaveClass(/is-active/);
  await expect(deep.locator('.doc-nav a[href="#quiz"]')).toBeHidden();
  await deep.close();
  const graphics = nav.locator('.doc-nav-topic', { has: page.locator('a[href="#graphics"]') });
  await graphics.locator('.doc-nav-toggle').click();
  await expect(nav.locator('a[href="#tickers"]')).toBeVisible();
});

test('the Companion setup guide is readable on a phone and links to the module', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/docs');
  await page.getByRole('button', { name: 'Pages under Run the show' }).click();
  const link = page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Stream Deck with Companion' });
  await expect(link).toBeVisible();
  await link.click();
  await expect(page).toHaveURL(/\/docs#companion$/);

  const guide = page.locator('#companion');
  await expect(guide.getByRole('heading', { name: 'Set up a Stream Deck with Companion' })).toBeInViewport();
  await expect(guide.getByRole('listitem')).toContainText([
    'Modules, press Import module package',
    /Stream Deck panel…[\s\S]*Pair a panel/,
    'NoaCG: NoaCG Studio',
    'Buttons, open Presets',
  ]);
  expect(await guide.evaluate((section) => section.scrollWidth - section.clientWidth)).toBeLessThanOrEqual(0);

  await guide.getByRole('link', { name: 'Download the Companion module' }).click();
  await expect(page).toHaveURL(/\/tools#companion$/);
  await expect(page.getByTestId('companion-download')).toHaveAttribute(
    'href',
    /^https:\/\/github\.com\/NoaCG\/NoaCG-Studio\/releases\b/,
  );
});

// Where a link into the page leaves its target once the scroll has stopped: the distance from
// the target's top to the line its scroll margin asks for. It waits for the scroll to START
// (every target here is far down) and then to hold still, so a smooth scroll is read at its end.
// Each pause also waits two rendered frames: a smooth scroll runs on the compositor and scrollY
// only moves when a frame is drawn, so two reads 250 ms apart with no frame between them can call
// a scroll still mid-flight. That is the likeliest reading of one 20.75 px miss on main that never
// reproduced; the message prints the signed offset so a repeat says which side it missed on.
// A link that never scrolls reads as NaN rather than hanging to the test's timeout.
async function landedOffset(page: Page, id: string) {
  return page.evaluate(async (id) => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    const pause = () => new Promise((resolve) => setTimeout(resolve, 250)).then(frame).then(frame);
    for (let i = 0; window.scrollY === 0; i++) {
      if (i === 40) return NaN;
      await pause();
    }
    let last = -1;
    while (window.scrollY !== last) {
      last = window.scrollY;
      await pause();
    }
    const target = document.getElementById(id)!;
    return target.getBoundingClientRect().top - parseFloat(getComputedStyle(target).scrollMarginTop);
  }, id);
}

// The app, the landing and the downloads page link into /docs sections. A lazy screenshot whose
// box was not reserved before it loaded (a `width: auto` cap) grew by its whole height after the
// browser had already aimed the scroll, and every link below it landed that far short: 448px for
// #tickers at 1366 wide, 347px at 390. #tickers sits below the end-credits picture and
// #example-vote below the phone-sized audience picture, the two shots that were capped that way.
for (const size of [{ width: 1366, height: 768 }, { width: 390, height: 844 }]) {
  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    test(`a deep link lands on its heading at ${size.width} wide, ${reducedMotion === 'reduce' ? 'without' : 'with'} smooth scrolling`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.emulateMedia({ reducedMotion });
      for (const id of ['tickers', 'example-vote']) {
        await page.goto('about:blank');
        await page.goto(`/docs#${id}`);
        const offset = await landedOffset(page, id);
        expect(Math.abs(offset), `/docs#${id} landed ${offset} px off`).toBeLessThan(3);
      }
      // The same from the section nav, the in-page route, to a topic below both pictures.
      await page.goto('about:blank');
      await page.goto('/docs');
      await page.locator('.doc-nav a[href="#claude-code"]').click();
      const offset = await landedOffset(page, 'claude-code');
      expect(Math.abs(offset), `nav link to #claude-code landed ${offset} px off`).toBeLessThan(3);
    });
  }
}

// The cause, checked for every shot rather than at two anchors: with no picture allowed to
// arrive, each frame already holds the box its width/height attributes promise.
test('the OSC guide names what it needs, every field, and how it fires with a graphic', async ({ page }) => {
  await page.goto('/docs#osc');
  const guide = page.locator('#osc');
  await expect(guide.getByRole('heading', { name: 'Send lighting cues with OSC' })).toBeVisible();
  await expect(guide).toContainText('NoaCG Bridge 0.13.0 or later');
  await expect(guide.locator('dt')).toHaveText(['Name', 'Destination', 'OSC address', 'Arguments', 'On Out']);
  await expect(guide).toContainText('put both in an All together folder');
  await expect(guide).toContainText('give the OSC cue a Delay');
  await expect(guide).toContainText('--allow-public-osc');
});

test('the OGraf server guide names what it needs, how to open the renderer page, and what the rows mean', async ({ page }) => {
  await page.goto('/docs#ograf-server');
  const guide = page.locator('#ograf-server');
  await expect(guide.getByRole('heading', { name: 'Run graphics on an OGraf server' })).toBeVisible();
  await expect(guide).toContainText('NoaCG Bridge 0.16.0 or later');
  await expect(guide).toContainText('/renderer/default/?id=studio-a');
  await expect(guide).toContainText('From OGraf server');
  await expect(guide).toContainText('Loaded, may be on air');
  await expect(guide).toContainText('no sign-in');
});

test('every docs screenshot reserves its height before it loads', async ({ page }) => {
  await page.route('**/docs/*.png', () => {});
  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/docs');
    const boxes = await page.locator('.doc-shot img').evaluateAll((imgs) =>
      (imgs as HTMLImageElement[]).map((img) => ({
        src: img.getAttribute('src'),
        loaded: img.naturalWidth > 0,
        width: img.clientWidth,
        gap: Math.abs(img.clientHeight - (img.clientWidth * Number(img.getAttribute('height'))) / Number(img.getAttribute('width'))),
      })),
    );
    expect(boxes.length).toBeGreaterThan(20);
    for (const box of boxes) {
      const name = `${box.src} at ${width} wide`;
      expect(box.loaded, name).toBe(false);
      // An unreserved box is 0x0, which fits any ratio, so it has to be a real width as well.
      expect(box.width, name).toBeGreaterThan(200);
      expect(box.gap, name).toBeLessThan(2);
    }
  }
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  test('every nav link shows, so nothing hides behind the module', async ({ page }) => {
    await page.goto('/docs');
    const links = page.locator('.doc-nav a[href^="#"]');
    const count = await links.count();
    expect(count).toBeGreaterThan(TOPICS.length);
    for (let i = 0; i < count; i++) await expect(links.nth(i)).toBeVisible();
  });
});

// The Graphics topic: how to import an SVG, then one page per graphic type (owner, 2026-09-21:
// "a user should open the docs, find a scoreboard, click on that, and see how it should be laid
// out"). Each type is its own nested section so the left nav can link straight to it, and each
// one carries its example file, its layer panel and its layer names.
test('the graphics topic has one page per type, each with its file, layers and names', async ({ page }) => {
  await page.goto('/docs');
  const graphics = page.locator('#graphics');
  // The anchors are what the rest of the repo and the app link to (ImportDesignStep links
  // #svg), so every one of them has to survive inside the topic.
  for (const id of ['first-graphic', 'svg', 'svg-layers', 'svg-rules', 'svg-export', 'svg-fonts', 'first-air']) {
    await expect(graphics.locator(`[id="${id}"]`)).toHaveCount(1);
  }
  const types: [string, string, string[]][] = [
    ['scoreboards', 'scoreboard.svg', ['Team 1', 'Score 1', 'Flash 1', 'Full time']],
    ['quiz', 'quiz.svg', ['Question', 'Answer A', 'Selected A', 'Correct A', 'Wrong A', 'Locked in', 'Answer box D']],
    ['svg-vote', 'live-vote.svg', ['Option 1', 'Bar 1', 'Percent 1', 'Winner 1', 'Vote badge']],
    ['countdowns', 'countdown.svg', ['05:00', 'Timer bar', 'Warning', 'Paused', 'Time up']],
    ['end-credits', 'end-credits.svg', ['Credits']],
    ['tickers', 'ticker.svg', ['Kicker', 'Story', 'Kicker box', 'Panel']],
  ];
  for (const [id, file, names] of types) {
    const type = graphics.locator(`section[id="${id}"]`);
    await expect(type).toHaveCount(1);
    // The nav reaches the page directly.
    await expect(page.locator(`.doc-nav a[href="#${id}"]`)).toHaveCount(1);
    // The example is downloadable and is really served: a 404 here is a reader told to
    // download a file that does not exist.
    const link = type.locator(`a[href="/docs/examples/${file}"]`);
    await expect(link).toHaveCount(1);
    const res = await page.request.get(`/docs/examples/${file}`);
    expect(res.status()).toBe(200);
    // The layer panel and the names list both name every layer the guide promises, and the
    // panel shows the one tree shape every type shares: Text on top, then Moments where the type
    // has any, then Board (https://github.com/NoaCG/NoaCG-Studio/blob/745c6f2dcd9ce5e82cc6655c652e08f0568800fd/docs/backlog/one-layer-naming-system-for-every-graphic.md).
    await expect(type.locator('.layers')).toHaveCount(1);
    for (const name of names) await expect(type).toContainText(name);
    const layers = type.locator('.layers > ul > li > .lyr .nm');
    const moments = !['end-credits', 'tickers'].includes(id);
    expect(await layers.allTextContents()).toEqual(id === 'end-credits' ? ['Text'] : moments ? ['Text', 'Moments', 'Board'] : ['Text', 'Board']);
  }
  // The SVG files live on their own page (/svg-templates); the docs list none of them.
  await expect(page.locator('a[href*="lower-third"]')).toHaveCount(0);
  await expect(page.locator('#svg-layers-package a[href="/svg-templates"]')).toHaveCount(1);
  // The Layer names page opens with the system: the three layers, the row rule, one full tree
  // and the table of every name, generated from words.json so it cannot drift from the matcher.
  const layerNames = page.locator('#svg-layers');
  // It OPENS with the five-line cheat sheet (owner, 2026-09-24): the whole system in the time a
  // student gives a page. The lines come from src/templates/behaviours/layer-names.json, and the
  // build fails when this copy, SVG_AUTHORING.md or the skill's disagrees
  // (scripts/check-example-layers.mjs); what this pins is that the page shows them, first.
  const system = JSON.parse(readFileSync(new URL('../src/templates/behaviours/layer-names.json', import.meta.url), 'utf8')) as { cheatSheet: string[] };
  const cheat = layerNames.locator('#svg-layers-cheat');
  await expect(cheat.locator('li')).toHaveCount(system.cheatSheet.length);
  await expect(cheat).toContainText('Answer box A');
  expect(await layerNames.locator('h3 + *').getAttribute('id')).toBe('svg-layers-cheat');
  await expect(layerNames).toContainText('The background is Panel');
  await expect(layerNames.locator('#svg-layers-files a[href="/docs/examples/name-tag.svg"]')).toHaveCount(1);
  expect((await page.request.get('/docs/examples/name-tag.svg')).status()).toBe(200);
  await expect(layerNames.locator('#svg-layers-system')).toHaveCount(1);
  await expect(layerNames).toContainText('A name is a word and a row');
  await expect(layerNames).toContainText('The spelling does not matter, the words do');
  await expect(layerNames.locator('.layers')).toHaveCount(1);
  // One heading row per behaviour with roles, the rule `publicBlock` in behaviour-docs.mjs applies.
  const words = JSON.parse(readFileSync(new URL('../src/templates/behaviours/words.json', import.meta.url), 'utf8')) as Record<string, { roles?: unknown[] }>;
  const typed = Object.entries(words).filter(([id, entry]) => id !== '_' && (entry.roles?.length ?? 0) > 0).length;
  await expect(layerNames.locator('table.doc-words .doc-words-type')).toHaveCount(typed);
  await expect(layerNames.locator('table.doc-words')).toContainText('Selected A');
  await expect(layerNames.locator('table.doc-words')).toContainText('Vastaus A');
  // The operator's buttons are named, or a type page is decoration.
  await expect(graphics).toContainText('Lock it in');
  await expect(graphics).toContainText('Reveal correct');
  await expect(graphics).toContainText('New game');
  await expect(graphics).toContainText('Call the winner');
  // The two text-box formats keep the rule each of them turns on.
  await expect(graphics).toContainText('A colon ends a role');
  await expect(graphics).toContainText('A colon ends a kicker');
  // A timer's content is a LENGTH read with parseFloat, so a colon truncates it silently
  // (templates/shared/clock.ts clockDurationSeconds). The guide exists to stop that mistake.
  await expect(graphics).toContainText('is two minutes, not two and a half');
  // The rules the whole import turns on: text stays text, and a moment layer is a hidden GROUP
  // because a hidden shape on its own is in no picker (svgImport.ts collects visible shapes only).
  await expect(graphics).toContainText('Keep text as text');
  await expect(graphics).toContainText('Illustrator');
  await expect(page.locator('#svg-layers')).toContainText('A hidden shape on its own is');
  // Measured on Illustrator 30.1 (2026-09-21): Export As writes no hidden layer at all, and the
  // legacy Save a Copy > SVG keeps them as a display:none class. The guide has to say which.
  await expect(page.locator('#svg')).toContainText('Save a Copy');
  await expect(page.locator('#svg')).toContainText('Use Artboards');
  await expect(page.locator('#svg-layers')).toContainText('Export As');
});

// A same-origin link with `download` saves the file even though the server says
// `Content-Disposition: inline` (noacg.studio does, measured 2026-09-21): the attribute decides.
// A reader who is told to download a file and gets a page of SVG markup instead is stuck.
test('an example link downloads the file rather than opening it', async ({ page }) => {
  await page.goto('/docs#svg-layers-files');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#svg-layers-files a[href="/docs/examples/quiz.svg"]').click(),
  ]);
  expect(download.suggestedFilename()).toBe('quiz.svg');
});

test('the four guides carry their load-bearing content', async ({ page }) => {
  await page.goto('/docs');

  // (a) Coding agents: the one install command that has to work when copied cold, plus the
  // loop's verbs.
  const agents = page.locator('#claude-code');
  // It opens with one way in for each agent (src/docs/agentRoutes.ts, #3407), the prompt that
  // needs no install among them, and what the user does during it, approving the account
  // connection, is said beside it.
  await expect(agents.getByTestId('agent-routes')).toHaveCount(1);
  await expect(agents).toContainText('It needs nothing installed');
  await expect(agents).toContainText('connect your NoaCG account in the browser');
  await expect(agents).toContainText('npm i -g @noacg/cli');
  await expect(agents).toContainText('scaffold');
  await expect(agents).toContainText('validate');
  await expect(agents).toContainText('save');
  await expect(agents).toContainText('Claude Code');

  // The chat connector: the address a reader pastes into a chat app, and what it will not do.
  const connector = page.locator('#chat-connector');
  await expect(connector).toContainText('https://noacg.studio/mcp');
  await expect(connector).toContainText('does not edit, delete, publish or play anything');
  // Only the clients really tried are named as working; the rest are said to be expected.
  await expect(connector).toContainText('have not been tried yet');

  // (b) CasparCG: the live-link command, and the honesty note. NoaCG Bridge has driven a real
  // 2.5.0 on the maintainer's machine (docs/BRIDGE.md §8) and the docs say exactly that, with
  // what is still unverified named beside it, so they stay true on the day someone tries it.
  const caspar = page.locator('#casparcg');
  await expect(caspar).toContainText('CG 1-20 ADD 1');
  await expect(caspar).toContainText('On a real CasparCG 2.5.0');
  await expect(caspar).toContainText('Not yet verified');
  await expect(caspar).toContainText('NoaCG Bridge');

  // (c) Browser sources: the rules that make or break an OBS/vMix setup.
  const browser = page.locator('#browser-source');
  await expect(browser).toContainText('Shutdown source when not visible');
  await expect(browser).toContainText('vMix');

});

// The chooser page. The rest of "Connect playout" documents how to play a package; this one is
// the question asked before any of that, and its whole job is that a reader finds the row for
// the system they already run. A host missing from the table is a reader with nowhere to go, so
// every target the product exports to is named here or this fails.
test('the package chooser names every export target, and the live route first', async ({ page }) => {
  await page.goto('/docs');
  const chooser = page.locator('#export');
  // Every host in export/registry.ts EXPORT_TARGETS, as a HAND-KEPT list. The registry cannot
  // be imported here - it reaches `../assets/gsap.min.js?raw`, a Vite-only specifier that
  // Playwright's transform does not resolve - so this does not catch a SEVENTH target added
  // without a row. It catches a row being lost from the six that exist, which is the likelier
  // edit; adding a target means adding it here too.
  for (const host of ['OBS', 'vMix', 'CasparCG', 'SPX', 'OGraf', 'LiveOS', 'H2R']) {
    await expect(chooser).toContainText(host);
  }
  // The honest lead: a production driven from NoaCG needs no package at all, and a reader who
  // downloads one for a show this page is about to run live has been sent the wrong way.
  await expect(chooser).toContainText('are you exporting at all');
  await expect(chooser.locator('a[href="#dashboard"]')).toHaveCount(1);
  // The two hosts that have their own guide are handed to it rather than re-explained.
  await expect(chooser.locator('a[href="#browser-source"]')).toHaveCount(1);
  await expect(chooser.locator('a[href="#casparcg"]')).toHaveCount(1);
});

// The non-SVG artwork guide. An SVG keeps its text and gets its own section; this one is for
// everything a reader actually turns up holding - a logo, a photograph, a Lottie file - and its
// value is the three facts nothing in the product says out loud.
test('the artwork guide carries the three facts a picture brings with it', async ({ page }) => {
  await page.goto('/docs');
  const artwork = page.locator('#artwork');

  // (a) A MISSING FONT IS SILENT. font-display: swap paints the fallback stack and keeps going
  // (export/bundledFonts.ts measured the heading's ink width moving ~5 px), so the only symptom
  // is a graphic that airs in the wrong face. Nothing warns; the page is the warning.
  await expect(artwork).toContainText('A missing font is silent');

  // (b) The exported operator page's image picker offers the pictures THAT GRAPHIC carries plus
  // None (control/controlPanelHtml.ts emitGraphic), which is not what "swap the file at playout"
  // leads a reader to expect. Getting this wrong is discovered on the night.
  await expect(artwork).toContainText('that graphic already carries');

  // (c) A Lottie a reader already has was placed before the inserter hid it until Play (#3960): it
  // is on screen from load and Stop leaves it there, which they need to know before it airs.
  await expect(artwork).toContainText('plays as soon as the graphic loads and it loops');
  await expect(artwork).toContainText('stays after Stop');

  // The guide hands the font-file case to the SVG guide rather than repeating it, so the target
  // of that link has to exist - an in-page link that goes nowhere is silent.
  await expect(artwork.locator('a[href="#svg-fonts"]')).toHaveCount(1);
  await expect(page.locator('[id="svg-fonts"]')).toHaveCount(1);
});

// The import walk. Short on purpose: the steps by the names the wizard uses, the two moments a
// reader would otherwise take for a fault (the canvas locks, a typed change does not air on its
// own), the Skip to finish shortcut, and the handoffs.
test('the import walk keeps its steps, its two surprises and its handoffs', async ({ page }) => {
  await page.goto('/docs');
  const walk = page.locator('#first-graphic');
  await expect(walk).toContainText('No account is needed until you publish');
  for (const step of ['Import graphic', 'Project format', 'Fields', 'Graphic type', 'Animation', 'Finish']) {
    await expect(walk).toContainText(step);
  }
  // Quoted from the app verbatim, so a reader searching the sentence lands here.
  await expect(walk).toContainText('Remove the current artwork before changing its authored canvas');
  await expect(walk).toContainText('1 change not on air yet');
  await expect(walk).toContainText('Update');
  await expect(walk).toContainText('Add to the production');
  await expect(walk).toContainText('Export it');
  // The footer shortcut goes to Finish, where both doors save (CreationWizard.tsx). Until
  // 2026-09-21 it was "Create project", which opened the code editor and saved nothing, and
  // the walk no longer names that door at all.
  await expect(walk).toContainText('Skip to finish');
  await expect(walk).not.toContainText('Create project');
  for (const href of ['#dashboard', '/app#/new']) {
    await expect(walk.locator(`a[href="${href}"]`).first()).toBeAttached();
  }
  await expect(page.locator('#getting-started a[href="#first-graphic"]')).toHaveCount(1);
});

// Working with other people. This guide is the only page that says what a TEAM is, and it is
// written while half the feature is still staged, so the load-bearing content is not the happy
// path - it is the boundary. A reader who follows it and expects a shared production gets a
// disabled button and no explanation, which is the one failure this section exists to prevent.
test('the teams guide sends people down the route that exists, and says which one does not', async ({ page }) => {
  await page.goto('/docs');
  const teams = page.locator('#teams');

  // (a) THE DOOR IS A PRODUCTION, and nothing else. `useTeamsAvailable` gates two mount points
  // (ProductionPage's header and ProductionsSection's row menu) and there is no team entry in the
  // topbar or in Settings, so a reader hunting for one finds nothing and concludes the feature is
  // missing. Both labels are quoted exactly as they render: "Share" in the production header,
  // "Share with a team…" in the productions list's row menu.
  await expect(teams).toContainText('press Share in its header');
  await expect(teams).toContainText('Share with a team');
  await expect(teams).toContainText('You always start from a production');
  // And the consequence for the reader this section is written for. A student who joins a class
  // team and owns nothing cannot reach the dialog at all, so every Yes in the roles table carries
  // that condition. Without this line the table promises a member three things they cannot do.
  await expect(teams).toContainText('you need a production of your own to open');

  // (b) THE LINK IS THE ROUTE, AND A CODE ALONE IS NOT. `JoinTeamDialog` is reachable only at
  // `#/join-team/<code>` (App.tsx renders it purely from the route), so a code has nowhere to go
  // unless the reader already holds a link. The share dialog prints the code in the largest type
  // on the screen, which is exactly why the guide has to say this: the owner walked it on
  // 2026-09-04 and could not work out what the code was for.
  await expect(teams).toContainText('gets nobody in who does not already hold a link');
  await expect(teams).toContainText('There is no email invitation');
  // The other half of the same fact, which is a security note rather than a convenience one: the
  // join screen's code field IS editable (`data-testid="join-team-code"`), so anybody who has ever
  // held a link to any team can redeem a code they overheard. A guide that said a bare code is
  // useless would be telling a teacher that reading one out is safe.
  await expect(teams).toContainText('can swap an overheard code into it');

  // (c) THE ROAD TO RUNNING A SHOW TOGETHER. `move-to-team` is enabled once a team is picked
  // (ShareWithTeamDialog `canMove`), and since the hosted control page was retired
  // (docs/work-specs/retire-hosted-control/spec.md) no shared link runs a show, so the guide sends
  // operators to a team rather than to a link, and no longer says moving does not work.
  await expect(teams).toContainText('move the production into a');
  await expect(teams).not.toContainText('Moving a production into a team does not');

  // (d) The two rules a reader cannot guess from the screen and cannot recover from. An owner has
  // no Leave button at all (backend/teams.ts leaveTeam refuses it, and the dialog draws Delete
  // team instead), and deleting takes the team's productions with it.
  await expect(teams).toContainText('An owner gets out by deleting the team');
  await expect(teams).toContainText('takes the productions the team holds with it');

  // (e) The handoffs. The links section points at what each link does, which is only useful if
  // the anchors work - an in-page anchor is silent when it breaks.
  for (const href of ['#dashboard', '#audience']) {
    await expect(teams.locator(`a[href="${href}"]`).first()).toBeAttached();
    await expect(page.locator(`[id="${href.slice(1)}"]`)).toHaveCount(1);
  }
  // And the nav carries it, because the section is reached by scrolling otherwise.
  await expect(page.locator('.doc-nav a[href="#teams"]')).toHaveCount(1);
});

// THE WORKED EXAMPLE (#data-example, #audience-no-chat). The owner's read on 2026-09-16 was
// that production data, bindings and tables are "a bit confusing - how are those supposed to be
// used?", and the page had no concrete example of any of them: tables were not documented
// anywhere at all. This section is one show carrying all three, so what it must keep is the
// example's own nouns. A reader copies them literally, and a screenshot is a photograph of them.
test('the worked example carries one show a reader can copy exactly', async ({ page }) => {
  await page.goto('/docs');
  const example = page.locator('#data-example');

  // (a) THE ADDRESSES, and `#data-example` is load-bearing OUTSIDE this page: the Data tab's
  // "How this tab works" drawer ends with a link to it (ProductionDataPanel.tsx), so renaming
  // the section breaks a link inside the product. `#audience-no-chat` is what the Audience
  // section above hands off to. Pinned here so both survive a restructure of the headings.
  await expect(page.locator('section[id="data-example"]')).toHaveCount(1);
  await expect(example.locator('[id="audience-no-chat"]')).toHaveCount(1);
  await expect(page.locator('.doc-nav a[href="#data-example"]')).toHaveCount(1);

  // (b) THE TREE, VERBATIM. The block is a copy-paste, and every screenshot below it is of the
  // screen this exact JSON produces - so a tree edited here without re-running docs-shots.mjs
  // would teach one thing and show another.
  const tree = example.locator('pre').first();
  await expect(tree).toContainText('"match": { "teamA": "Otava", "scoreA": 2, "teamB": "Karhut", "scoreB": 1 }');
  await expect(tree).toContainText('"tickerItems"');

  // (c) THE FOUR GRAPHICS, by their catalog names, because "make a scoreboard" is not a
  // reproducible instruction and their FIELD TITLES are what the rest of the example binds by.
  // TWO of them are scoreboards on purpose: the section's headline claim is that one value
  // moves every graphic that reads it, and a pool where no two graphics want the same number
  // can only assert that. Dropping the second one would quietly cost the example its point.
  for (const name of ['Match Strip', 'Quiet Score', 'House Wire', 'House Strap']) {
    await expect(example).toContainText(name);
  }

  // (d) The rule the whole section exists to teach, in both directions: a title finds a path,
  // and a column name finds a field.
  await expect(example).toContainText('match.scoreA');
  await expect(example).toContainText('Bind all by title');
  await expect(example).toContainText('Load data row');

  // (e) The honest boundary. Publishing needs an account and the hosted backend, so the join
  // link is the one step the docs run could not take - and the page says which (src/docs/
  // AGENTS.md: where something is expected rather than measured, say so).
  await expect(example.locator('.callout.truth')).toContainText('taken on trust');

  // (f) The answer to the question this half was written for. Chat sources is the first panel on
  // the Audience tab and wants a Twitch channel, so a reader with neither has to be told, in
  // this many words, that they are not missing a thing.
  await expect(example).toContainText('Simulate 3 arrivals');
  await expect(example).toContainText('have neither, and do not need one');
});
// The screenshots. They are generated by `node scripts/docs-shots.mjs` and committed, so the
// failure mode is a RENAMED FILE rather than a broken layout: the page still reads fine with
// empty frames in it, and nothing else would say so. Checking that each one decoded is the
// whole point - a 404 gives a zero natural width.
//
// EVERY `.doc-shot` on the page, not just the SVG guide's. The guide was the only section with
// pictures when this was written and the selector said so, which meant the worked example's
// shots (#data-example, 2026-09-16) would have shipped past the one gate that catches a
// squashed or missing one. Each section's count is asserted too, so a shot that is quietly
// DELETED fails here rather than leaving a paragraph pointing at nothing.
test('every docs screenshot loads at the size the page reserved for it', async ({ page }) => {
  await page.goto('/docs');
  await expect(page.locator('#first-graphic .doc-shot img')).toHaveCount(2);
  // Two per type: the example as it renders, and the Fields step after the drop.
  await expect(page.locator('#graphics .doc-type .doc-shot img')).toHaveCount(12);
  await expect(page.locator('#data-example .doc-shot img')).toHaveCount(7);
  // One guide shows at a time, so each page is opened in turn and its own shots are read. The
  // total has to come back to every shot in the document: one on a page no link reaches would
  // otherwise never be looked at.
  const seen = new Set<string>();
  for (const id of await pageIds(page)) {
    await openPage(page, id);
    const visible = await page.locator('.doc-shot img:visible').evaluateAll((imgs) => imgs.map((img) => img.getAttribute('src')!));
    for (const src of visible) seen.add(src);
  }
  const shots = page.locator('.doc-shot img');
  const count = await shots.count();
  expect(seen.size).toBe(count);
  for (let i = 0; i < count; i++) {
    const img = shots.nth(i);
    await openPage(page, (await img.evaluate((el) => el.closest('section[id]')!.id)));
    // `loading="lazy"` means nothing fetches until the frame is near the viewport.
    await img.scrollIntoViewIfNeeded();
    await expect(img).toHaveJSProperty('complete', true);
    const natural = await img.evaluate((el: HTMLImageElement) => ({
      width: el.naturalWidth, height: el.naturalHeight,
    }));
    expect(natural.width).toBeGreaterThan(0);
    // The DECLARED size has to match the real one. Each frame hard-codes width/height so the
    // page reserves the right box before the lazy image arrives, which means a regenerated
    // screenshot of a different shape ships SQUASHED and still decodes fine - and since
    // 2026-08-30 a change under public/docs/ plans only this spec and the landing one, so this
    // is the gate. Nothing else in the repo compares the two. The zero check above stays: a
    // missing attribute reads back as 0, which would otherwise match a 404's natural size.
    expect(natural).toEqual({
      width: Number(await img.getAttribute('width')),
      height: Number(await img.getAttribute('height')),
    });
    // Alt text is the caption for anyone who cannot see the picture, and the one thing about a
    // screenshot that no gate other than a person would otherwise catch.
    expect((await img.getAttribute('alt'))?.length ?? 0).toBeGreaterThan(20);
  }
});

test('every command block is one copy-paste, with a copy button', async ({ page }) => {
  await page.goto('/docs#claude-code');
  const blocks = page.locator('.doc-body pre');
  const count = await blocks.count();
  expect(count).toBeGreaterThanOrEqual(10);
  // src/docs/docs.ts wraps each <pre> and adds the button; the page is complete without it,
  // so a broken module shows up here rather than as a silently unhelpful page.
  await expect(page.locator('.doc-body .cmd')).toHaveCount(count);
  await expect(page.locator('.doc-body .cmd-copy')).toHaveCount(count);

  // The bootstrap prompt is the block a beginner copies first, so prove that button really
  // writes the whole prompt to the clipboard, not a truncated first line. It is the one
  // the Tools page shows, from the same source.
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.locator('#claude-code').getByTestId('agent-pick-other').click();
  const bootstrap = page.locator('#claude-code .cmd', { has: page.getByTestId('agent-prompt') });
  await bootstrap.locator('.cmd-copy').click();
  await expect(bootstrap.locator('.cmd-copy')).toHaveText('Copied');
  const clipboard = await page.evaluate(() => navigator.clipboard.readText());
  // npx is the reason the prompt works at once: a freshly installed plugin only loads in the
  // next session, so the current one has to run without it.
  expect(clipboard.trim()).toBe(AGENT_PROMPT);
  expect(clipboard).toContain('npx -y @noacg/cli@');
});

test('mobile docs commands fit clear of Copy and still copy exactly', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/docs#agent-setup');

  const installLine = '/plugin install noacg --marketplace NoaCG/NoaCG-Studio';
  const blocks = page.locator('.doc-body .cmd');
  // Reference's block, the last of the two: the agent routes above it show the same line.
  const copy = blocks.filter({ hasText: installLine }).last().locator('.cmd-copy');
  await expect(copy).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));

  // Every page in turn: a block on a page that is not showing has no boxes to measure.
  const clashes: string[] = [];
  for (const id of await pageIds(page)) {
    await openPage(page, id);
    clashes.push(...await page.locator('.doc-body .cmd:visible').evaluateAll((shells) => shells.flatMap((shell) => {
    const pre = shell.querySelector('pre');
    const button = shell.querySelector('.cmd-copy')?.getBoundingClientRect();
    if (!pre || !button || pre.textContent?.includes('\n')) return [];

    const range = document.createRange();
    range.selectNodeContents(pre);
    const underButton = Array.from(range.getClientRects()).some((line) =>
      line.left < button.right && line.right > button.left &&
      line.top < button.bottom && line.bottom > button.top,
    );
    return underButton || pre.scrollWidth > pre.clientWidth ? [pre.innerText] : [];
    })));
  }
  expect(clashes).toEqual([]);
  await openPage(page, 'claude-code');

  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await copy.click();
  await expect(copy).toHaveText('Copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(installLine);

  await openPage(page, 'data-example');
  const json = blocks.filter({ hasText: 'Junior final starts at 19:30' }).locator('pre');
  await expect(json).toHaveCSS('white-space', 'pre');
  expect(await json.evaluate((pre) => pre.scrollWidth > pre.clientWidth)).toBe(true);
});

test('the agent guide offers both install routes, and they are the real ones', async ({ page }) => {
  await page.goto('/docs');
  const agents = page.locator('#claude-code');
  // The plugin route is the one that carries the /noacg:graphic skill, so it
  // leads. `owner/repo` is the documented GitHub shorthand and the marketplace name comes from
  // the `name` field in .claude-plugin/marketplace.json - if either half drifts the command
  // silently installs nothing (owner, 2026-08-26: a personal handle here is fine, it is normal
  // practice; what is not fine is the guide not working).
  await expect(agents).toContainText('claude plugin marketplace add NoaCG/NoaCG-Studio');
  await expect(agents).toContainText('claude plugin install noacg@noacg-studio');
  // A person in a Claude Code session (2.1.275 or later) does both halves in one command, which
  // is the form every install guide leads with; the shell pair above stays for agents and scripts.
  await expect(agents).toContainText('/plugin install noacg --marketplace NoaCG/NoaCG-Studio');
  // Codex installs the same plugin from the same root marketplace manifest, which is what
  // replaced the manual `~/.codex/skills/` copy and the separate `codex mcp add`. Both halves
  // are pinned for the same reason as the Claude pair: a drift here installs nothing, silently.
  await expect(agents).toContainText('codex plugin marketplace add NoaCG/NoaCG-Studio --sparse .claude-plugin --sparse cli');
  await expect(agents).toContainText('codex plugin add noacg@noacg-studio');
  // The server on its own stays documented for people who do not want the skill.
  await expect(agents).toContainText('claude mcp add noacg -- npx -y @noacg/cli mcp');
  // Owner, 2026-08-28: every command, one by one, stays in Reference, deleted nowhere; the guide
  // opens with the short per-agent routes (#3407) above it.
  const reference = page.locator('#claude-code h3#agent-setup');
  await expect(reference).toHaveText('Reference');
  const routesFirst = await page.evaluate(() => {
    const routes = document.querySelector('#claude-code [data-testid="agent-routes"]');
    const ref = document.querySelector('#claude-code h3#agent-setup');
    return Boolean(routes && ref && routes.compareDocumentPosition(ref) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  expect(routesFirst).toBe(true);
});

test('the page for agents sets up each agent, copies, and leads on to the guides', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/tools');
  await page.locator('main a[href="/agents"], .doc-body a[href="/agents"]').first().click();
  await expect(page).toHaveURL(/\/agents$/);
  await expect(page.locator('h1')).toHaveText('Use NoaCG with your agent');

  // Each choice shows its own steps, and only those.
  const picker = page.locator('#coding-agent');
  for (const route of AGENT_ROUTES) {
    await picker.getByText(route.label, { exact: true }).click();
    for (const other of AGENT_ROUTES) {
      await expect(picker.getByTestId(`agent-steps-${other.id}`)).toBeVisible({ visible: other === route });
    }
  }

  // The connector's address copies exactly.
  const connector = page.locator('#chat-app');
  await connector.locator('.cmd-copy').click();
  await expect(connector.locator('.cmd-copy')).toHaveText('Copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('https://noacg.studio/mcp');

  // What needs a person's yes, in the words that matter.
  await expect(page.locator('#you-decide')).toContainText('You publish the production; the agent cannot.');

  // Both guides open at their own section.
  for (const guide of ['claude-code', 'chat-connector']) {
    await page.goto('/agents');
    await page.locator(`.doc-body a[href="/docs#${guide}"]`).click();
    await expect(page.locator(`section[id="${guide}"]`)).toBeVisible();
  }
});

test('Getting started points a coding-agent owner at the CLI', async ({ page }) => {
  await page.goto('/docs');
  // Owner, 2026-08-29: "we should inform people to use the NoaCG CLI tool straight from their
  // own Claude Code or Codex". The agent guide already existed, at the bottom, under "For
  // developers" - the last place a reader with Claude Code open would scroll to. So the route
  // is named on the FIRST section too, and this pins that it stays there: the callout, both
  // agent names, and a link that actually reaches the guide rather than restating it.
  const callout = page.locator('#getting-started .callout');
  await expect(callout).toHaveCount(1);
  await expect(callout).toContainText('Claude Code');
  await expect(callout).toContainText('Codex');
  await expect(callout).toContainText('NoaCG CLI');
  await expect(callout.locator('a[href="#claude-code"]')).toHaveCount(1);
  // The install commands stay in ONE place. A second copy here is the thing that goes stale.
  await expect(callout).not.toContainText('npx');

  // Owner, 2026-09-27: a new reader should understand NoaCG and start in about 30 seconds, with
  // the CLI, SVG import and Bridge easy to find. So the callout is the three ways to start, each
  // with its own door, and the list under it names both roads to air. The order is the studio's
  // first screen (owner, 2026-09-28, EntryStep.tsx) - a template, your own SVG, AI - so a reader
  // who starts here recognises it. The order is the point, so it is pinned by position.
  const ways = callout.locator('ul > li');
  await expect(ways).toHaveCount(3);
  await expect(ways.nth(0).locator('a[href="/app#/new"]')).toHaveCount(1);
  await expect(ways.nth(1).locator('a[href="#first-graphic"]')).toHaveCount(1);
  await expect(ways.nth(1).locator('a[href="/svg-templates"]')).toHaveCount(1);
  await expect(ways.nth(2).locator('a[href="#claude-code"]')).toHaveCount(1);
  const start = page.locator('#getting-started');
  await expect(start.locator('a[href="#browser-source"]')).toHaveCount(1);
  await expect(start.locator('a[href="/tools#bridge"]')).toHaveCount(1);

  // The agent guide opens with the same steps the studio's Create with AI card and the Tools page
  // show (src/docs/agentRoutes.ts), before any of the explanation, so they never tell it differently.
  const opening = page.locator('#claude-code h3#agent-install + p + [data-testid="agent-routes"]');
  await expect(opening).toHaveCount(1);
  await expect(opening.getByTestId('agent-steps-claude')).toContainText('In a Claude Code session');
});

// PRINTING. The page is a dark one and a browser drops backgrounds by default, so without the
// print block in src/docs/docs.css every word prints as near-white ink on white paper and the
// sheet comes out blank. That block is pure CSS - no gate reads it, and deleting it would break
// nothing a build can see - so this is what stands between it and a silent regression. Until
// 2026-09-20 the cover rode on a spec for two dated handout sections; they are gone and the
// print block is not, so the assertion is kept and pointed at the block itself.
test('the docs page prints as it reads, in ink rather than in white', async ({ page }) => {
  await page.goto('/docs');
  await page.emulateMedia({ media: 'print' });

  // The conversion: dark text on a white page. `--paper` is the body colour and `--void` the
  // background, and both are redeclared for print.
  const ink = await page.evaluate(() => {
    const cs = getComputedStyle(document.body);
    return { color: cs.color, background: cs.backgroundColor };
  });
  expect(ink).toEqual({ color: 'rgb(0, 0, 0)', background: 'rgb(255, 255, 255)' });
  // The prose has its own colour (`--text`), and it has to be redeclared for print too, or the
  // body copy prints near-white on white while the headings look fine.
  await expect(page.locator('#getting-started > p').first()).toHaveCSS('color', 'rgb(22, 24, 28)');

  // The nav is a screen affordance and its grid track goes with it, or every sheet carries an
  // empty column down the left.
  await expect(page.locator('.doc-nav')).toBeHidden();

  // And the whole page prints, rather than one section of it. Naming a section in the address
  // must not select it: that rule existed for the handout sheets and was removed with them.
  // The emulation is re-stated after the navigation on purpose - if it ever stopped persisting,
  // dropping it would leave this half asserting screen visibility and passing for nothing.
  await page.goto('/docs#casparcg');
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('#claude-code')).toBeVisible();
  await expect(page.locator('#getting-started')).toBeVisible();

  await page.emulateMedia({ media: null });
});

test('the docs page routes back into the product', async ({ page }) => {
  await page.goto('/docs');
  // At least one door into the studio, and it opens the creation wizard like the landing's CTAs.
  await expect(page.locator('a[href="/app#/new"]').first()).toBeVisible();
});
