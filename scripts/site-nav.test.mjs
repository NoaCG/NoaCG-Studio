// The site's top bar and footer are one of each, the same on every public page: no page writes its own.
// guards: app.html, public/404.html, index.html, ograf.html, privacy.html, terms.html, docs.html, tools.html, agents.html, casparcg.html, sofie.html, obs-scoreboard.html, compare.html, compare/spx-graphics.html, compare/ograf-studio.html, compare/loopic.html, compare/singular-live.html, compare/h2r-graphics.html, templates.html, svg-templates.html, whats-new.html, roadmap.html, changelog.html, src/site-chrome.css, src/brandCore.css, vercel.json
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  pagePath,
  renderSiteChrome,
  renderSiteFooter,
  renderSiteHeader,
  renderSiteNav,
  SITE_FOOTER,
  SITE_FOOTER_MARKER,
  SITE_HEADER_MARKER,
  SITE_NAV,
  SITE_PAGES,
} from './site-nav.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** file -> path, for every public page. */
const PAGES = Object.fromEntries(Object.entries(SITE_PAGES).map(([p, { file }]) => [file, p]));
const ROOT_PAGES = readdirSync(ROOT).filter((f) => f.endsWith('.html'));
const read = (file) => readFileSync(path.join(ROOT, file), 'utf8');
const linksOf = (html) => [...html.matchAll(/<a([^>]*)>([^<]+)<\/a>/g)].map((m) => m[2]);
const FOOTER_LINKS = SITE_FOOTER.flatMap((list) => list.links);
const count = (html, needle) => html.split(needle).length - 1;

test('every public page takes the shared top bar and footer, and links their stylesheet first', () => {
  for (const file of Object.keys(PAGES)) {
    const html = read(file);
    assert.equal(count(html, SITE_HEADER_MARKER), 1, `${file}: needs exactly one ${SITE_HEADER_MARKER}`);
    assert.equal(count(html, SITE_FOOTER_MARKER), 1, `${file}: needs exactly one ${SITE_FOOTER_MARKER}`);
    const sheets = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(sheets[0], '/src/site-chrome.css', `${file}: link /src/site-chrome.css before its own stylesheets`);
  }
});

// THE DUPLICATION GUARD. A hand-written bar or footer is how the copies drifted before: the
// What's new page's bar, and eight footers with eight different sets of links. Every page at the
// root is checked, so a new public page that copies one in fails here too.
test('no page writes its own top bar or footer', () => {
  const siteHrefs = new Set([...SITE_NAV, ...FOOTER_LINKS].map((l) => l.href).filter((h) => h.startsWith('/')));
  for (const file of ROOT_PAGES) {
    const raw = read(file);
    const marked = raw.includes(SITE_HEADER_MARKER) || raw.includes(SITE_FOOTER_MARKER);
    assert.ok(file in PAGES || !marked, `${file}: carries the chrome markers but is not in SITE_PAGES`);
    const html = raw.replace(/<!--[\s\S]*?-->/g, '');
    assert.ok(!/<footer[\s>]/.test(html), `${file}: writes its own <footer>; use ${SITE_FOOTER_MARKER}`);
    assert.ok(!/class="[^"]*\bwordmark\b/.test(html), `${file}: writes its own wordmark; use ${SITE_HEADER_MARKER}`);
    assert.ok(!/<header[^>]*class="[^"]*\btop\b/.test(html), `${file}: writes its own top bar; use ${SITE_HEADER_MARKER}`);
    // An in-page nav (the docs' section list) is fine; one that links the site's pages is a copied bar.
    for (const [, nav] of html.matchAll(/<nav[\s>]([\s\S]*?)<\/nav>/g)) {
      const hrefs = [...nav.matchAll(/href="([^"#?]+)/g)].map((m) => m[1]);
      const site = hrefs.filter((h) => h === '/' || h.startsWith('/app') || siteHrefs.has(h));
      assert.deepEqual(site, [], `${file}: a hand-written <nav> links the site's pages; use ${SITE_HEADER_MARKER}`);
    }
  }
});

test('the rendered page carries one bar and one footer, and no marker survives', () => {
  for (const [file, here] of Object.entries(PAGES)) {
    const out = renderSiteChrome(read(file), here);
    assert.equal(count(out, '<header class="top">'), 1, file);
    assert.equal(count(out, '<footer class="site">'), 1, file);
    assert.ok(!out.includes('<!--site:'), `${file}: a marker survived`);
  }
});

test('the top bar shows the same links on every page, and marks only the page you are on', () => {
  const expected = SITE_NAV.map((l) => l.label);
  for (const [file, here] of Object.entries(PAGES)) {
    const nav = renderSiteNav(`/${file}`);
    assert.deepEqual(linksOf(nav), expected, file);
    const current = [...nav.matchAll(/href="([^"]+)" aria-current="page"/g)].map((m) => m[1]);
    assert.deepEqual(current, SITE_NAV.some((l) => l.href === here) ? [here] : [], file);
  }
  assert.ok(!SITE_NAV.some((l) => l.href === '/roadmap'), 'the roadmap stays out of the top bar for now (owner, 2026-10-07)');
});

test('the footer shows the same links on every page, and marks only the page you are on', () => {
  const expected = FOOTER_LINKS.map((l) => l.label);
  for (const [file, here] of Object.entries(PAGES)) {
    const footer = renderSiteFooter(`/${file}`);
    assert.deepEqual(linksOf(footer), expected, file);
    const current = [...footer.matchAll(/href="([^"]+)" aria-current="page"/g)].map((m) => m[1]);
    assert.deepEqual(current, FOOTER_LINKS.some((l) => l.href === here) ? [here] : [], file);
  }
  assert.match(renderSiteFooter('/docs.html'), /NoaCG Studio &middot; Documentation/);
  assert.match(renderSiteFooter('/'), /target="_blank" rel="noopener noreferrer">Source<\/a>/);
});

// The agents page could be reached from the landing only through Tools, and the comparison pages only
// through one row of a table in the docs.
test('every public page is in the footer, or linked from a page that is', () => {
  const inFooter = new Set(FOOTER_LINKS.map((l) => l.href));
  const bodyLinks = (file) => [...read(file).matchAll(/<!--[\s\S]*?-->|<a[^>]*href="(\/[^"]*)"/g)].filter((m) => m[1]).map((m) => pagePath(m[1])); // a link in a comment does not count
  const under = new Set(Object.entries(SITE_PAGES).filter(([p]) => inFooter.has(p)).flatMap(([, { file }]) => bodyLinks(file)));
  const lost = Object.keys(SITE_PAGES).filter((p) => p !== '/' && !inFooter.has(p) && !under.has(p));
  assert.deepEqual(lost, [], 'no way in from the landing: add the page to SITE_FOOTER, or link it from one that is there');
});

// The owner's four (2026-12-03, Status added 2026-12-23): What's new, Docs, Status and Products (Tools until
// 2026-12-26), drawn as the outlined one, and none of the landing's section links. Start creating follows the nav, outside it, so a phone can
// drop the nav to its own row and keep the button beside the logo.
test("the bar is What's new, Docs, Status and Products, then Start creating", () => {
  assert.deepEqual(SITE_NAV.map((l) => [l.label, l.href]), [["What's new", '/whats-new'], ['Docs', '/docs'], ['Status', 'https://status.noacg.studio'], ['Products', '/tools']]);
  assert.match(renderSiteNav('/'), /<a href="https:\/\/status\.noacg\.studio" target="_blank" rel="noopener noreferrer">Status<\/a>/);
  assert.match(renderSiteNav('/'), /<a class="prominent" href="\/tools">Products<\/a>/);
  assert.match(renderSiteNav('/docs.html'), /<a href="\/docs" aria-current="page">Docs<\/a>/);
  assert.ok(!renderSiteNav('/').includes('href="#'), 'no section links in the bar');
  assert.match(renderSiteHeader('/'), /<\/nav>\s*<a class="btn btn-amber" href="\/app#\/new">Start creating<\/a>\s*<\/header>/);
  assert.equal(pagePath('/index.html'), '/');
  assert.equal(pagePath('/whats-new/?x=1'), '/whats-new');
});

// The page was /downloads until 2026-12-03, and that address is in READMEs, release notes, the
// Companion module's help and people's bookmarks: it and its .html form go to /tools.
test('the old Downloads address redirects to the Tools page', () => {
  const { redirects } = JSON.parse(read('vercel.json'));
  for (const source of ['/downloads', '/downloads.html']) {
    const rule = redirects.find((r) => r.source === source);
    assert.ok(rule, `vercel.json: no redirect from ${source}`);
    assert.equal(rule.destination, '/tools', source);
  }
});

// ONE SOURCE FOR THE BRAND'S VALUES. The chrome imports src/brandCore.css, which the app's
// brandTokens.css imports too, rather than restating its colours and faces: that is how the two
// copies drifted before. Never the app's tokens: the pages use names like --text and --border for
// their own colours. And no page's inline <style> may declare a brand name, because the build
// moves linked stylesheets after inline styles: the page's value would win in development and the
// brand's silently win in production.
const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

test('the chrome restates no brand value, and no page redeclares one', () => {
  const brand = stripComments(read('src/brandCore.css'));
  const declared = new Set([...brand.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
  const hexes = [...brand.matchAll(/--[\w-]+\s*:\s*#([0-9a-fA-F]{6})/g)].map((m) => m[1].toLowerCase());
  const chrome = stripComments(read('src/site-chrome.css')).toLowerCase();
  assert.match(chrome, /@import "\.\/brandcore\.css";/, 'src/site-chrome.css: import ./brandCore.css');
  assert.ok(!chrome.includes('brandtokens.css'), 'src/site-chrome.css: the app tokens stay off the public pages');
  for (const hex of hexes) {
    const rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(',\\s*');
    assert.ok(!chrome.includes(`#${hex}`), `src/site-chrome.css restates #${hex}; read the brand token`);
    assert.ok(!new RegExp(`rgba?\\(\\s*${rgb}\\b`).test(chrome), `src/site-chrome.css restates #${hex} as rgb(); mix the brand token`);
  }
  for (const face of ['space grotesk', 'jetbrains mono', 'ibm plex sans']) {
    assert.ok(!chrome.includes(face), `src/site-chrome.css names "${face}"; read the brand font token`);
  }
  for (const file of Object.keys(PAGES)) {
    for (const [, style] of read(file).matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
      for (const [, name] of stripComments(style).matchAll(/(--[\w-]+)\s*:/g)) {
        assert.ok(!declared.has(name), `${file}: its inline style redeclares the brand token ${name}`);
      }
    }
  }
});

// SEARCH AND SHARE TAGS (docs/work-specs/seo/spec.md, step 1). Every public page and the editor
// tell a search engine what they are and where they live, and a shared link shows a card. Each
// page writes its own words; this pins that none is missing, that no two pages share a title or a
// description (a search engine then picks one and hides the other), and that the canonical address
// is the page's own clean URL, which the sitemap lists.
test('every public page has its own title, description, canonical address and share card', () => {
  const ORIGIN = 'https://noacg.studio';
  const pages = { ...PAGES, 'app.html': '/app' };
  const seen = { title: new Map(), description: new Map() };
  for (const [file, p] of Object.entries(pages)) {
    const head = read(file).split('</head>')[0];
    const tag = (re) => head.match(re)?.[1]?.replace(/\s+/g, ' ').trim();
    const meta = (attr, name) => tag(new RegExp(`<meta\\s+${attr}="${name}"\\s+content="([^"]*)"`));
    const title = tag(/<title>([^<]+)<\/title>/);
    const description = meta('name', 'description') ?? tag(/name="description"\s+content="([^"]*)"/);
    const url = `${ORIGIN}${p}`;
    assert.ok(title, `${file}: needs a <title>`);
    assert.ok(description && description.length >= 50, `${file}: needs a description of at least 50 characters`);
    for (const [kind, value] of [['title', title], ['description', description]]) {
      assert.ok(!seen[kind].has(value), `${file}: same ${kind} as ${seen[kind].get(value)}`);
      seen[kind].set(value, file);
    }
    assert.equal(tag(/<link rel="canonical" href="([^"]+)"/), url, `${file}: canonical`);
    assert.equal(meta('property', 'og:url'), url, `${file}: og:url`);
    for (const name of ['og:title', 'og:description', 'og:type', 'og:site_name']) {
      assert.ok(meta('property', name), `${file}: needs ${name}`);
    }
    assert.match(meta('property', 'og:image') ?? '', /^https:\/\/noacg\.studio\/.+\.png$/, `${file}: og:image is an absolute PNG`);
    assert.equal(meta('name', 'twitter:card'), 'summary_large_image', `${file}: twitter:card`);
    assert.doesNotMatch(head, /name="robots"[^>]*noindex/, `${file}: must not be noindex`);
    assert.doesNotMatch(`${title} ${description}`, /—/, `${file}: no em dash in public text`);
  }
});

test('the landing describes NoaCG Studio in structured data that parses', () => {
  const blocks = [...read('index.html').matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.equal(blocks.length, 1);
  const graph = JSON.parse(blocks[0][1])['@graph'];
  const types = graph.map((node) => node['@type']);
  assert.deepEqual(types, ['Organization', 'WebSite', 'SoftwareApplication']);
  const app = graph[2];
  assert.equal(app.offers.price, '0');
  assert.equal(app.operatingSystem, 'Web browser');
  // No rating or review: there are none to report, and invented ones break search guidelines.
  assert.ok(!('aggregateRating' in app) && !('review' in app));
});

test('the app without scripts and the page for an unknown address say where to go', () => {
  const pages = { 'app.html': /<noscript>([\s\S]*?)<\/noscript>/.exec(read('app.html'))?.[1] ?? '', 'public/404.html': read('public/404.html') };
  for (const [file, html] of Object.entries(pages)) {
    const links = [...html.matchAll(/<a[^>]*href="([^"]+)"/g)].map((m) => m[1]);
    for (const href of ['/docs', '/tools']) assert.ok(links.includes(href), `${file}: links ${href}`);
    // Served at any depth, so every address is from the root.
    for (const href of links) assert.ok(href === '/app' || href in SITE_PAGES, `${file}: ${href} is a page of the site`);
  }
});
