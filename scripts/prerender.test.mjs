// guards: src/templates/**, src/model/wizard.ts, src/model/taxonomy.ts, public/template-previews/**, templates.html, index.html, svg-templates.html, obs-scoreboard.html, docs.html
// Guards for the prerender emitter (scripts/prerender.mjs). Everything pinned here fails
// SILENTLY in production - a wrong namespace, an unescaped quote or a shifting URL all
// produce a file that looks fine and is worthless - so none of it is covered by the build
// merely succeeding.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  appLink,
  assignSlugs,
  hasPreview,
  HUB_MARKER,
  loadCatalogEntries,
  neighbours,
  pageSlug,
  previewPath,
  renderTemplatesHub,
  robots,
  setCategories,
  setStyleLabels,
  sitemap,
  templatePage,
} from './prerender.mjs';
import { readFileSync } from 'node:fs';
import { SITE_PAGES } from './site-nav.mjs';

const variant = (over = {}) => ({
  id: 'lt01',
  category: 'lower-third',
  name: 'Name Strap',
  styleTag: 'minimal',
  description: 'A clean two-line name strap.',
  maxLines: 2,
  suggestedLines: [{}, {}],
  logo: 'none',
  animationPresets: ['slide-in'],
  ...over,
});

test('the sitemap declares the sitemaps.org namespace', () => {
  const xml = sitemap([{ slug: 'name-strap', variant: variant() }]);
  // The plural is the protocol namespace; "sitemap.org" is discarded wholesale by crawlers.
  assert.match(xml, /xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9"/);
  assert.doesNotMatch(xml, /www\.sitemap\.org/);
  // Every public page in SITE_PAGES, the editor and every template page.
  const pages = Object.keys(SITE_PAGES);
  assert.equal((xml.match(/<url>/g) ?? []).length, pages.length + 2);
  for (const p of [...pages, '/app', '/templates/name-strap']) {
    assert.match(xml, new RegExp(`<loc>https://noacg\\.studio${p === '/' ? '/' : p}</loc>`), `sitemap lists ${p}`);
  }
});

test('robots.txt lets crawlers read every page, keeps them out of the API and points at the sitemap', () => {
  const txt = robots();
  assert.match(txt, /^User-agent: \*$/m);
  assert.match(txt, /^Disallow: \/api\/$/m);
  // The noindex pages say so themselves; a robots.txt block would hide that from the crawler.
  for (const p of ['/', '/output', '/bridge', '/join', '/app', ...Object.keys(SITE_PAGES)]) {
    assert.doesNotMatch(txt, new RegExp(`^Disallow: ${p}$`, 'm'), `${p} stays crawlable`);
  }
  assert.match(txt, /^Sitemap: https:\/\/noacg\.studio\/sitemap\.xml$/m);
});

test('slugs are readable, unique, and stable against a later addition', () => {
  assert.equal(pageSlug('Name Strap — Bold!'), 'name-strap-bold');
  assert.equal(pageSlug('///'), 'template');

  const first = assignSlugs([variant(), variant({ id: 'lt02', name: 'Score Bug' })]);
  assert.deepEqual(first.map((entry) => entry.slug), ['name-strap', 'score-bug']);

  // A THIRD design colliding on name must not renumber the two that already shipped: the
  // collision suffix is the variant id, never a counter.
  const second = assignSlugs([
    variant(),
    variant({ id: 'lt02', name: 'Score Bug' }),
    variant({ id: 'lt03', name: 'Score Bug' }),
  ]);
  assert.equal(second.find((entry) => entry.variant.id === 'lt01').slug, 'name-strap');
  assert.deepEqual(
    second.filter((entry) => entry.slug.startsWith('score-bug')).map((entry) => entry.slug).sort(),
    ['score-bug-lt02', 'score-bug-lt03'],
  );
});

test('catalog text is escaped into every place it lands', () => {
  const html = templatePage({
    slug: 'quote-card',
    variant: variant({
      name: 'Quote "Card" & Co',
      description: 'Shows a <script>alert(1)</script> quote.',
    }),
  });
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /&lt;script&gt;/);
  // The name reaches a title, an h1 and an og:title - the ATTRIBUTE ones are where a raw
  // quote would break out of the markup.
  assert.match(html, /<meta property="og:title" content="Quote &quot;Card&quot; &amp; Co - NoaCG Studio" \/>/);
});

test('every page carries the metadata a crawler and a share card need', () => {
  const html = templatePage({ slug: 'name-strap', variant: variant() });
  for (const needle of [
    '<title>',
    'name="description"',
    'rel="canonical"',
    'property="og:title"',
    'property="og:description"',
    'property="og:image"',
    '<meta property="og:site_name" content="NoaCG Studio" />',
    '<meta name="twitter:card" content="summary_large_image" />',
    'href="/app#/new/lt01"',
  ]) {
    assert.ok(html.includes(needle), `missing ${needle}`);
  }
  // The page must say something true about the design, not just boilerplate.
  assert.match(html, /A clean two-line name strap\./);
  assert.match(html, /up to 2 text lines/);
});

test('the CTA and footer link both open the wizard with this design preselected', () => {
  // #/new/<variantId> (src/app/router.ts) opens the creation wizard straight onto this
  // design's Fields step - never the generic /app entry a visitor would have to re-search
  // the catalog from (docs/PRERENDER.md).
  assert.equal(appLink(variant()), '/app#/new/lt01');
  // A variant id shaped like a URL-hostile string still round-trips through one segment.
  assert.equal(appLink(variant({ id: 'score/bug lt02' })), '/app#/new/score%2Fbug%20lt02');

  const html = templatePage({ slug: 'name-strap', variant: variant() });
  assert.equal((html.match(/href="\/app#\/new\/lt01"/g) ?? []).length, 2);
});

test('a data-driven design says so instead of claiming zero text lines', () => {
  const html = templatePage({
    slug: 'results-board',
    variant: variant({ maxLines: 0, suggestedLines: [], logo: 'none' }),
  });
  assert.match(html, /Data-driven - no free text lines\./);
});

test('the public page prints the display label for a style family, never the stored id', () => {
  // `noacg` is an internal tag; a marketing page showing it leaks the data model at exactly
  // the moment a stranger is deciding whether this looks professional.
  setStyleLabels({ noacg: 'Bold & on-air' });
  const html = templatePage({ slug: 'house-strap', variant: variant({ styleTag: 'noacg' }) });
  assert.match(html, /Bold &amp; on-air/);
  assert.doesNotMatch(html, /<dd>noacg<\/dd>/);

  // A family with no label yet still reads sanely rather than rendering "undefined".
  setStyleLabels({});
  const bare = templatePage({ slug: 'x', variant: variant({ styleTag: 'brand-new' }) });
  assert.match(bare, /<dd>brand new<\/dd>/);
});

// THE TEMPLATES HUB AND THE LINKS BETWEEN TEMPLATE PAGES (docs/work-specs/seo/spec.md, AC-4).
// A page only the sitemap points at is an orphan: search engines rank it low and a reader can
// never reach it. The hub links every design, and each design links its category neighbours.

const entriesOf = (list) => assignSlugs(list.map(([id, category, name]) => variant({ id, category, name })));
const sample = () =>
  entriesOf([
    ['lt01', 'lower-third', 'Name Strap'],
    ['lt02', 'lower-third', 'Anchor Bar'],
    ['lt03', 'lower-third', 'Corner Tag'],
    ['sb01', 'scoreboard', 'Score Bug'],
  ]);

test('the hub lists every design under its category, in the wizard order, each linking its page', () => {
  setCategories([
    { id: 'scoreboard', name: 'Scoreboards' },
    { id: 'lower-third', name: 'Lower thirds' },
  ]);
  const html = renderTemplatesHub(sample());
  for (const slug of ['name-strap', 'anchor-bar', 'corner-tag', 'score-bug']) {
    assert.equal(html.split(`href="/templates/${slug}"`).length - 1, 1, `the hub links /templates/${slug} once`);
  }
  assert.ok(html.indexOf('id="scoreboard"') < html.indexOf('id="lower-third"'), 'categories in the wizard order');
  assert.match(html, /<a href="#lower-third">Lower thirds <small>3<\/small><\/a>/);
  // Sorted by name inside a category.
  assert.ok(html.indexOf('Anchor Bar') < html.indexOf('Corner Tag') && html.indexOf('Corner Tag') < html.indexOf('Name Strap'));
});

test('a template page links the hub, its category and its neighbours, never itself', () => {
  setCategories([{ id: 'lower-third', name: 'Lower thirds' }]);
  const entries = sample();
  const strap = entries.find((e) => e.slug === 'name-strap');
  // After it in name order, wrapping round: every design is someone's neighbour.
  assert.deepEqual(neighbours(strap, entries).map((e) => e.slug), ['anchor-bar', 'corner-tag']);
  assert.deepEqual(neighbours(strap, entries, 1).map((e) => e.slug), ['anchor-bar']);
  const html = templatePage(strap, entries);
  assert.match(html, /href="\/templates"/);
  assert.match(html, /href="\/templates#lower-third">Lower thirds</);
  assert.match(html, /href="\/templates\/anchor-bar"/);
  assert.match(html, /href="\/templates\/corner-tag"/);
  assert.doesNotMatch(html, /href="\/templates\/name-strap"/);
  assert.doesNotMatch(html, /href="\/templates\/score-bug"/, 'only designs of its own category');
  assert.match(html, /Lower thirds: all 3 templates/);
});

test('a template page shares its own preview, and falls back to the landing shot until it has one', () => {
  const own = templatePage({ slug: 'name-strap', variant: variant() });
  assert.ok(hasPreview(variant()), 'public/template-previews/lt01.jpg is committed');
  assert.match(own, /<meta property="og:image" content="https:\/\/noacg\.studio\/template-previews\/lt01\.jpg" \/>/);
  assert.match(own, /<img class="shot" src="\/template-previews\/lt01\.jpg"/);
  const bare = templatePage({ slug: 'x', variant: variant({ id: 'no-such-design' }) });
  assert.match(bare, /<meta property="og:image" content="https:\/\/noacg\.studio\/landing\/shot-title\.png" \/>/);
});

test('the picture loader stands before the first picture on the hub and on a template page', () => {
  const entries = entriesOf([['sb08', 'scoreboard', 'Club Scorebug'], ['sb01', 'scoreboard', 'Score Bug']]);
  for (const html of [renderTemplatesHub(entries), templatePage(entries[0], entries)]) {
    const loader = html.indexOf('new IntersectionObserver');
    assert.ok(loader > 0 && loader < html.indexOf('<img '), 'a picture before it is asked for by the browser');
  }
});

test('the hub page is a public page with the marker its list goes in', () => {
  assert.equal(SITE_PAGES['/templates']?.file, 'templates.html');
  assert.equal(readFileSync(new URL('../templates.html', import.meta.url), 'utf8').split(HUB_MARKER).length - 1, 1);
  // The landing and the SVG template library both lead to it.
  for (const file of ['index.html', 'svg-templates.html']) {
    assert.match(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), /href="\/templates"/, `${file} links the hub`);
  }
});

test('the OBS guide connects Club Scorebug, its category and the editor at one public URL', () => {
  const entries = entriesOf([['sb08', 'scoreboard', 'Club Scorebug'], ['sb01', 'scoreboard', 'Score Bug']]);
  const [club, other] = entries;
  const link = 'href="/obs-scoreboard"';
  const hub = renderTemplatesHub(entries);
  assert.ok(hub.includes(link));
  assert.ok(templatePage(club, entries).includes(link));
  assert.ok(!templatePage(other, entries).includes(link));
  for (const file of ['index.html', 'docs.html']) {
    assert.ok(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').includes(link), file);
  }
  const guide = readFileSync(new URL('../obs-scoreboard.html', import.meta.url), 'utf8');
  assert.ok(guide.includes(`href="${appLink(club.variant)}"`));
  assert.equal(sitemap(entries).split('<loc>https://noacg.studio/obs-scoreboard</loc>').length - 1, 1);
});

// Over the REAL catalog: a design added without a hub link or a preview picture fails here.
test('no template page is an orphan, and every design has its preview picture', async () => {
  const entries = await loadCatalogEntries();
  const hub = renderTemplatesHub(entries);
  assert.equal(entries.find((entry) => entry.variant.id === 'sb08')?.slug, 'club-scorebug');
  const orphans = entries.filter((e) => !hub.includes(`href="/templates/${e.slug}"`)).map((e) => e.slug);
  assert.deepEqual(orphans, [], 'every /templates/<slug> is linked from the hub');
  const unpictured = entries.filter((e) => !hasPreview(e.variant)).map((e) => e.variant.id);
  assert.deepEqual(unpictured, [], `capture them: node scripts/template-previews.mjs --missing (${previewPath({ id: '<id>' })})`);
});
