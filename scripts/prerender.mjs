// Static prerender for the marketing surface (docs/PRERENDER.md), run after `vite build`.
//
// The app is a Vite SPA: every crawler that asks for a template gets the same empty shell.
// This emits REAL HTML into dist/ - one page per catalog design, plus a sitemap and a
// robots.txt - so the catalog is indexable and a shared link shows something before any
// JavaScript runs.
//
// Metadata comes from the app's own catalog through Vite's SSR loader, NOT from a hand-kept
// list beside it. That is the whole point: a design added to the catalog gets its page on
// the next build, and a page can never describe a design that no longer exists.
//
// It reads the VARIANT DESCRIPTORS (`variantsFor`) rather than the richer `templateMeta()`,
// and that is deliberate: templateMeta derives a field schema by actually BUILDING each
// template, which runs `DOMParser` and therefore needs a browser. Everything a marketing
// page needs - name, description, category, style, line capacity, logo support, motion - is
// declared on the variant already. The alternative was a DOM dependency (against
// `root/keep-generated-template-self-contained-runtime`) or a headless browser in the build; a
// page does not need
// either to be true.

import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from 'vite';
import { SITE_PAGES } from './site-nav.mjs';

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptsDir, '..');
const distDir = path.join(projectRoot, 'dist');

/** Canonical origin for absolute URLs. Vercel sets the same value explicitly so preview and
 *  production builds cannot drift from the public address. */
const SITE_ORIGIN = (process.env.SITE_ORIGIN ?? 'https://noacg.studio').replace(/\/+$/, '');

const escape = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** URL-shaped slug: hyphens, not the underscores model/slug.ts wants for folder names. */
function pageSlug(name) {
  return (
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'template'
  );
}

/** Slugs must be unique AND stable: a name collision appends the variant id rather than a
 *  counter, so adding a design can never renumber - and therefore never break - the URL of
 *  one that already shipped. */
function assignSlugs(variants) {
  const bySlug = new Map();
  for (const variant of variants) {
    const base = pageSlug(variant.name);
    const list = bySlug.get(base) ?? [];
    list.push(variant);
    bySlug.set(base, list);
  }
  const out = [];
  for (const [base, list] of bySlug) {
    for (const variant of list) {
      out.push({ variant, slug: list.length === 1 ? base : `${base}-${pageSlug(variant.id)}` });
    }
  }
  return out.sort((a, b) => a.slug.localeCompare(b.slug));
}

/** The app's own display labels, loaded at run time - a public page must never print a
 *  stored id like `noacg`. Populated in main(); the fallback only matters if a family is
 *  added to the catalog without a label, which the humanised id at least reads sanely. */
let styleLabels = {};

/** Injected by main() from the app, and by the tests - so the label path is exercised
 *  rather than only its fallback. */
export function setStyleLabels(labels) {
  styleLabels = labels ?? {};
}

const LABEL = (id) => String(id).replace(/-/g, ' ');
const styleLabel = (tag) => styleLabels[tag] ?? LABEL(tag);

/** The wizard's categories in its own order, with the names the app shows ("Lower thirds"):
 *  the hub lists the designs in this order and every page uses these names. Populated in
 *  main() and by the dev server (vite.config.ts), injected by the tests. */
let categories = [];

export function setCategories(list) {
  categories = list ?? [];
}

const categoryName = (id) => categories.find((c) => c.id === id)?.name ?? LABEL(id);

/** Each design's preview picture (scripts/template-previews.mjs writes them, keyed by the variant
 *  id because a slug follows the name). The share card and the hub's cards both show it. */
export const previewPath = (variant) => `/template-previews/${encodeURIComponent(variant.id)}.jpg`;
export const PREVIEW_DIR = path.join(projectRoot, 'public', 'template-previews');
export const hasPreview = (variant) => existsSync(path.join(PREVIEW_DIR, `${variant.id}.jpg`));
/** The picture a page shows: the design's own, or the landing's on-air shot until it has one
 *  (the build warns, and scripts/prerender.test.mjs fails, for each design without). */
const pictureOf = (variant) => (hasPreview(variant) ? previewPath(variant) : '/landing/shot-title.png');

/** The designs grouped by category, in the wizard's category order, each group sorted by name.
 *  A category the list does not know goes last rather than being dropped. */
export function byCategory(entries) {
  const groups = new Map(categories.map((c) => [c.id, []]));
  for (const entry of entries) {
    const id = entry.variant.category;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(entry);
  }
  return [...groups]
    .filter(([, list]) => list.length > 0)
    .map(([id, list]) => ({
      id,
      name: categoryName(id),
      entries: list.sort((a, b) => a.variant.name.localeCompare(b.variant.name) || a.slug.localeCompare(b.slug)),
    }));
}

/** The designs shown under "More <category>" on a template page: the ones after it in its
 *  category's name order, wrapping round, so every design is someone's neighbour and the links
 *  spread over the whole category instead of all pointing at its first few. */
export function neighbours(entry, entries, count = 8) {
  const group = byCategory(entries.filter((e) => e.variant.category === entry.variant.category))[0]?.entries ?? [];
  const at = group.findIndex((e) => e.slug === entry.slug);
  const out = [];
  for (let i = 1; i < group.length && out.length < count; i++) out.push(group[(at + i) % group.length]);
  return out;
}

/** One design as a card: its picture and its name, linking its page. Shared by the hub and the
 *  neighbours on each template page. */
function card(entry) {
  const { variant, slug } = entry;
  return `<li><a href="/templates/${escape(slug)}"><img src="${escape(pictureOf(variant))}" alt="" width="1200" height="630" loading="lazy" decoding="async" /><span>${escape(variant.name)}</span></a></li>`;
}

/** The hub's list (templates.html, in place of HUB_MARKER): a link to each category, then each
 *  category's designs. Static HTML, complete without JavaScript. */
export const HUB_MARKER = '<!--templates:hub-->';

export function renderTemplatesHub(entries) {
  const groups = byCategory(entries);
  const nav = groups
    .map((g) => `<a href="#${escape(g.id)}">${escape(g.name)} <small>${g.entries.length}</small></a>`)
    .join('\n        ');
  const sections = groups.map(
    (g) => `      <section class="hub-set" id="${escape(g.id)}">
        <h2>${escape(g.name)}</h2>
        <ul class="hub-grid">
          ${g.entries.map(card).join('\n          ')}
        </ul>
      </section>`,
  );
  return `      <nav class="hub-nav" aria-label="Categories">
        ${nav}
      </nav>
${sections.join('\n')}`;
}

/** Declared line capacity, not a built schema - see the header note on why. */
function fieldSummary(variant) {
  const lines = variant.maxLines ?? 0;
  const parts = [];
  if (lines > 0) parts.push(`up to ${lines} text line${lines === 1 ? '' : 's'}`);
  const suggested = variant.suggestedLines?.length ?? 0;
  if (suggested > 0) parts.push(`${suggested} filled in by default`);
  if (variant.logo && variant.logo !== 'none') parts.push(`logo slot (${LABEL(variant.logo)})`);
  return parts.length ? `${parts.join(', ')}.` : 'Data-driven - no free text lines.';
}

/** The wizard deep link (docs/PRERENDER.md, src/app/router.ts): `#/new/<variantId>` opens the
 *  creation wizard with this design preselected, dropped straight on Fields — never creating a
 *  project until the user finishes the wizard. Encoded like every other router segment. */
function appLink(variant) {
  return `/app#/new/${encodeURIComponent(variant.id)}`;
}

function templatePage(entry, entries = [entry]) {
  const { variant, slug } = entry;
  const more = neighbours(entry, entries);
  const inCategory = entries.filter((e) => e.variant.category === variant.category).length;
  const catName = categoryName(variant.category);
  const cta = appLink(variant);
  const meta = {
    name: variant.name,
    description: variant.description,
    category: variant.category,
    styleFamily: variant.styleTag,
    motion: variant.animationPresets?.[0] ?? null,
    steps: variant.defaultSteps ? 'multi-step reveal' : 'single reveal',
  };
  const title = `${meta.name} - ${LABEL(meta.category)} template | NoaCG Studio`;
  const description = `${meta.description} Free broadcast graphics template - export to SPX, CasparCG, OGraf, H2R, LiveOS or a plain HTML overlay for OBS and vMix.`;
  const canonical = `${SITE_ORIGIN}/templates/${slug}`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escape(title)}</title>
<meta name="description" content="${escape(description)}" />
<link rel="canonical" href="${escape(canonical)}" />
<meta name="theme-color" content="#0a0c10" />
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png" />
<meta property="og:title" content="${escape(meta.name)} - NoaCG Studio" />
<meta property="og:description" content="${escape(meta.description)}" />
<meta property="og:type" content="article" />
<meta property="og:url" content="${escape(canonical)}" />
<meta property="og:image" content="${escape(SITE_ORIGIN + pictureOf(variant))}" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta property="og:image:alt" content="${escape(meta.name)} on air" />
<meta property="og:site_name" content="NoaCG Studio" />
<meta name="twitter:card" content="summary_large_image" />
<style>
  :root { color-scheme: dark; --bg:#0a0c10; --panel:#12161d; --line:#242a34; --text:#e8ecf2; --dim:#9aa4b2; --amber:#f5a524; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--text); font:16px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif; }
  main { max-width:52rem; margin:0 auto; padding:3rem 1.25rem 4rem; }
  a { color:var(--amber); }
  .kicker { text-transform:uppercase; letter-spacing:.12em; font-size:.75rem; color:var(--dim); }
  h1 { font-size:clamp(1.75rem,4vw,2.5rem); line-height:1.15; margin:.4rem 0 .75rem; }
  .lede { font-size:1.125rem; color:var(--dim); margin:0 0 2rem; }
  .cta { display:inline-block; background:var(--amber); color:#1a1206; font-weight:600; text-decoration:none; padding:.7rem 1.15rem; border-radius:.5rem; }
  .facts { border:1px solid var(--line); background:var(--panel); border-radius:.75rem; padding:1.25rem; margin:2rem 0; }
  .facts dl { display:grid; grid-template-columns:minmax(8rem,auto) 1fr; gap:.5rem 1rem; margin:0; }
  dt { color:var(--dim); } dd { margin:0; }
  ul.targets { list-style:none; padding:0; display:flex; flex-wrap:wrap; gap:.5rem; }
  ul.targets li { border:1px solid var(--line); border-radius:999px; padding:.25rem .75rem; font-size:.875rem; color:var(--dim); }
  .crumbs a { color:var(--dim); text-decoration:none; } .crumbs a:hover { color:var(--amber); }
  .shot { display:block; width:100%; height:auto; aspect-ratio:1200/630; border-radius:.75rem; border:1px solid var(--line); margin:0 0 1.5rem; background:var(--panel); }
  ul.cards { list-style:none; padding:0; margin:0 0 1rem; display:grid; gap:1rem; grid-template-columns:repeat(auto-fill,minmax(11rem,1fr)); }
  ul.cards a { display:block; color:var(--text); text-decoration:none; font-size:.9rem; }
  ul.cards a:hover span { color:var(--amber); }
  ul.cards img { display:block; width:100%; height:auto; border-radius:.5rem; border:1px solid var(--line); margin-bottom:.35rem; background:var(--panel); }
  footer { border-top:1px solid var(--line); margin-top:3rem; padding-top:1.5rem; color:var(--dim); font-size:.9rem; }
</style>
</head>
<body>
<main>
  <p class="kicker crumbs"><a href="/templates">Templates</a> / <a href="/templates#${escape(variant.category)}">${escape(catName)}</a></p>
  <h1>${escape(meta.name)}</h1>
  <p class="lede">${escape(meta.description)}</p>
  <img class="shot" src="${escape(pictureOf(variant))}" alt="${escape(meta.name)} with its sample text" width="1200" height="630" />
  <p><a class="cta" href="${escape(cta)}">Open in NoaCG Studio</a></p>

  <div class="facts">
    <dl>
      <dt>Category</dt><dd>${escape(LABEL(meta.category))}</dd>
      <dt>Content</dt><dd>${escape(fieldSummary(variant))}</dd>
      <dt>Style</dt><dd>${escape(meta.styleFamily ? styleLabel(meta.styleFamily) : 'n/a')}</dd>
      ${meta.motion ? `<dt>Default motion</dt><dd>${escape(LABEL(meta.motion))}</dd>` : ''}
      <dt>Reveal</dt><dd>${escape(meta.steps)}</dd>
    </dl>
  </div>

  <h2>Export it anywhere</h2>
  <ul class="targets">
    <li>SPX Graphics</li><li>CasparCG</li><li>OGraf (EBU v1)</li>
    <li>H2R Graphics</li><li>LiveOS</li><li>HTML overlay (OBS / vMix)</li>
  </ul>
  <p>Or render it straight to MP4, transparent WebM, ProRes or a PNG sequence.</p>
${
  more.length
    ? `
  <h2>More ${escape(catName.toLowerCase())}</h2>
  <ul class="cards">
    ${more.map(card).join('\n    ')}
  </ul>
  <p><a href="/templates#${escape(variant.category)}">All ${inCategory} ${escape(catName.toLowerCase())}</a></p>
`
    : ''
}
  <footer>
    <p><strong>NoaCG Studio</strong> - premium broadcast graphics, built by choosing.
    Free, open source (AGPL-3.0), no account needed to create, preview or export.</p>
    <p><a href="/">Home</a> &middot; <a href="/templates">All templates</a> &middot; <a href="${escape(cta)}">Open the editor</a> &middot;
       <a href="https://github.com/NoaCG/NoaCG-Studio">Source</a></p>
  </footer>
</main>
</body>
</html>
`;
}

/** Every indexable address: the editor, every public page in SITE_PAGES (scripts/site-nav.mjs, the
 *  same list the top bar and footer are built from, so a new public page cannot be left out) and
 *  every template page. No `priority` or `changefreq`: Google ignores both, and a hand-kept
 *  number per page was one more thing to drift. */
function sitemap(entries) {
  const urls = [
    ...Object.keys(SITE_PAGES).map((p) => `${SITE_ORIGIN}${p}`),
    `${SITE_ORIGIN}/app`,
    ...entries.map((entry) => `${SITE_ORIGIN}/templates/${entry.slug}`),
  ];
  // sitemapS.org, plural - the sitemaps.org protocol namespace. A crawler that does not
  // recognise the namespace discards the whole file, so this string is load-bearing.
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((loc) => `  <url><loc>${escape(loc)}</loc></url>`).join('\n')}
</urlset>
`;
}

/** Everything may be crawled except the API, which has nothing to read. The pages that must not
 *  be indexed (/output, /bridge, /join) stay crawlable on purpose: they say noindex in a header
 *  or a meta tag (vercel.json), and a crawler blocked by robots.txt never sees that, so it could
 *  still list the bare address. */
const robots = () => `User-agent: *
Allow: /
Disallow: /api/

Sitemap: ${SITE_ORIGIN}/sitemap.xml
`;

/**
 * The catalog, slugged and ready to write - through Vite's SSR loader, which is the fixed cost
 * of this step and the reason it is separated from the page loop below.
 *
 * Exported so `scripts/catalog-cost.mjs` measures THIS loader and THIS loop rather than a copy
 * of them: the number it reports is what a build actually pays per design, and a copy would
 * quietly stop being that.
 */
export async function loadCatalogEntries() {
  return withCatalogServer(catalogEntries);
}

/** The catalog's designs through a Vite server's SSR loader: the build's own middleware-mode one
 *  (loadCatalogEntries) or the dev server, which renders the hub on each request (vite.config.ts).
 *  Sets the style labels and category names the pages print, as a side effect. */
export async function catalogEntries(server) {
  const taxonomy = await server.ssrLoadModule('/src/model/taxonomy.ts');
  setStyleLabels(taxonomy.STYLE_FAMILY_LABELS);
  const catalog = await server.ssrLoadModule('/src/templates/catalog.ts');
  const wizard = await server.ssrLoadModule('/src/model/wizard.ts');
  const browsable = wizard.CATEGORIES.filter((category) => category.group !== 'imported');
  setCategories(browsable.map((c) => ({ id: c.id, name: c.name })));
  const variants = browsable.flatMap((category) => catalog.variantsFor(category.id));
  const entries = assignSlugs(variants);
  if (entries.length === 0) throw new Error('the catalog resolved to zero templates');
  return entries;
}

async function withCatalogServer(fn) {
  // Middleware mode: we only want the module graph, never a listening port - so this is
  // safe to run in CI beside the real build.
  const server = await createServer({
    root: projectRoot,
    configFile: path.join(projectRoot, 'vite.config.ts'),
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'warn',
  });
  try {
    return await fn(server);
  } finally {
    await server.close();
  }
}

/** Write one directory + index.html per design. This loop is the whole per-design cost. */
export async function writeTemplatePages(entries, outDir) {
  await rm(outDir, { recursive: true, force: true });
  for (const entry of entries) {
    const dir = path.join(outDir, entry.slug);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'index.html'), templatePage(entry, entries), 'utf8');
  }
}

/** The hub page the build wrote from templates.html, with its list put in place of the marker. */
async function writeHub(entries, file) {
  const html = await readFile(file, 'utf8');
  if (!html.includes(HUB_MARKER)) throw new Error(`${file}: no ${HUB_MARKER} to fill`);
  await writeFile(file, html.replace(HUB_MARKER, () => renderTemplatesHub(entries)), 'utf8');
}

async function main() {
  const entries = await loadCatalogEntries();
  await writeTemplatePages(entries, path.join(distDir, 'templates'));
  await writeHub(entries, path.join(distDir, 'templates.html'));
  const unpictured = entries.filter((e) => !hasPreview(e.variant)).map((e) => e.variant.id);
  if (unpictured.length) console.warn(`No preview image yet (node scripts/template-previews.mjs --missing): ${unpictured.join(', ')}`);
  await writeFile(path.join(distDir, 'sitemap.xml'), sitemap(entries), 'utf8');
  await writeFile(path.join(distDir, 'robots.txt'), robots(), 'utf8');
  console.log(`Prerendered ${entries.length} template pages + sitemap.xml + robots.txt`);
}

export { appLink, assignSlugs, pageSlug, robots, sitemap, templatePage };

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
