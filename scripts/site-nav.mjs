// THE SITE'S CHROME: one top bar and one footer, the same on every public page (the landing,
// /ograf, /privacy, /terms, /docs, /tools, /whats-new and /roadmap).
//
// Each page holds the markers `<!--site:header-->` and `<!--site:footer-->`, and the
// generated-pages plugin in vite.config.ts replaces them with renderSiteChrome(<page>, <path>), in
// the dev server and in the build. Their look is src/site-chrome.css, which every one of those
// pages links. Before this each page carried a hand-written copy of both, and the copies drifted:
// the What's new page showed a different set of links from the landing, a reader lost the links
// they had come in with (owner, 2026-10-07), and the eight footers listed eight different sets.
// The only thing that changes between pages is which link is marked as the current one, and the
// page's name beside "NoaCG Studio" in the footer.
//
// FOUR LINKS, NO SECTION LINKS (owner, 2026-12-03 and 2026-12-23). The bar used to carry the
// landing's sections (Create, Play or export, OGraf) too; the landing is short enough to scroll,
// and what visitors come back for is What's new, the Docs, the status page (so anyone can check
// whether NoaCG is working; docs/STATUS_PAGE.md) and the Products page. Those four are the whole bar.
// Status is on another host, so it opens in a new tab as the footer's Source does. Products, the
// page with what NoaCG makes (NoaCG Studio, NoaCG Bridge, the Companion module, the CLI),
// is `prominent`: drawn as an outlined button. All four stay on a phone, on a row of their own
// under the logo (src/site-chrome.css). The page was called Downloads until
// 2026-12-03 and Tools until 2026-12-26; its address is still /tools (vercel.json).

/** The top bar's links, left to right. The Start creating button follows them. */
export const SITE_NAV = [
  { label: "What's new", href: '/whats-new' },
  { label: 'Docs', href: '/docs' },
  { label: 'Status', href: 'https://status.noacg.studio', external: true },
  { label: 'Products', href: '/tools', prominent: true },
];

/** The footer's links in four short lists, so that every public page is one press from every other
 *  one: a page only the sitemap knew, or one three presses deep, was never found from the landing
 *  (owner, 2026-12-25). A new public page gets its link here, or sits under one that is here, as each
 *  /compare/<product> does under Compare. */
export const SITE_FOOTER = [
  { name: 'Create', links: [
    { label: 'Products', href: '/tools' },
    { label: 'Templates', href: '/templates' },
    { label: 'SVG templates', href: '/svg-templates' },
    { label: 'With your agent', href: '/agents' },
    { label: 'OGraf', href: '/ograf' },
  ] },
  { name: 'Play out', links: [
    { label: 'CasparCG', href: '/casparcg' },
    { label: 'OBS scoreboard', href: '/obs-scoreboard' },
    { label: 'Compare', href: '/compare' },
  ] },
  { name: 'Follow', links: [
    { label: "What's new", href: '/whats-new' },
    { label: 'Roadmap', href: '/roadmap' },
    { label: 'Status', href: 'https://status.noacg.studio', external: true },
    { label: 'Source', href: 'https://github.com/NoaCG/NoaCG-Studio', external: true },
  ] },
  { name: 'Help', links: [
    { label: 'Docs', href: '/docs' },
    { label: 'Contact', href: 'mailto:contact.noacg@gmail.com' },
    { label: 'Terms', href: '/terms' },
    { label: 'Privacy', href: '/privacy' },
  ] },
];

/** Every public page: its source file, and its name beside "NoaCG Studio" at the start of the
 *  footer (the landing says what NoaCG is). A page with the chrome markers must be listed here. */
export const SITE_PAGES = {
  '/': { file: 'index.html', name: 'Broadcast graphics and playout' },
  '/ograf': { file: 'ograf.html', name: 'OGraf' },
  '/obs-scoreboard': { file: 'obs-scoreboard.html', name: 'OBS scoreboard' },
  '/casparcg': { file: 'casparcg.html', name: 'CasparCG' },
  '/sofie': { file: 'sofie.html', name: 'Sofie' },
  '/compare': { file: 'compare.html', name: 'Compare' },
  '/compare/spx-graphics': { file: 'compare/spx-graphics.html', name: 'SPX Graphics and NoaCG' },
  '/compare/ograf-studio': { file: 'compare/ograf-studio.html', name: 'OGraf Studio and NoaCG' },
  '/compare/loopic': { file: 'compare/loopic.html', name: 'Loopic and NoaCG' },
  '/compare/singular-live': { file: 'compare/singular-live.html', name: 'Singular.live and NoaCG' },
  '/compare/h2r-graphics': { file: 'compare/h2r-graphics.html', name: 'H2R Graphics and NoaCG' },
  '/privacy': { file: 'privacy.html', name: 'Privacy' },
  '/terms': { file: 'terms.html', name: 'Terms' },
  '/docs': { file: 'docs.html', name: 'Documentation' },
  '/tools': { file: 'tools.html', name: 'Products' },
  '/agents': { file: 'agents.html', name: 'Agents' },
  '/templates': { file: 'templates.html', name: 'Templates' },
  '/svg-templates': { file: 'svg-templates.html', name: 'SVG templates' },
  '/whats-new': { file: 'whats-new.html', name: "What's new" },
  '/roadmap': { file: 'roadmap.html', name: 'Roadmap' },
  '/changelog': { file: 'changelog.html', name: 'Changelog' },
};

export const SITE_HEADER_MARKER = '<!--site:header-->';
export const SITE_FOOTER_MARKER = '<!--site:footer-->';

/** `/whats-new.html`, `/whats-new` and `/whats-new/` all name the What's new page; `/index.html` is `/`. */
export function pagePath(path) {
  const p = String(path ?? '/').split(/[?#]/)[0].replace(/\.html$/, '').replace(/\/+$/, '');
  return p === '' || p === '/index' ? '/' : p;
}

const current = (href, here) => (href === here ? ' aria-current="page"' : '');
const newTab = (link) => (link.external ? ' target="_blank" rel="noopener noreferrer"' : '');

/** The top bar's <nav> for the page at `path`, indented to sit inside the header. */
export function renderSiteNav(path) {
  const here = pagePath(path);
  const links = SITE_NAV.map((link) => {
    const cls = link.prominent ? ' class="prominent"' : '';
    return `        <a${cls} href="${link.href}"${current(link.href, here)}${newTab(link)}>${link.label}</a>`;
  });
  return ['<nav>', ...links, '      </nav>'].join('\n');
}

/** The bar's one call to action, after the nav: on a phone the nav drops to its own row and this
 *  stays beside the logo. */
export const START_BUTTON = '<a class="btn btn-amber" href="/app#/new">Start creating</a>';

/** The whole top bar: the mark, the wordmark home, the nav and the Start creating button. */
export function renderSiteHeader(path) {
  return [
    '<header class="top">',
    '      <div class="mark" aria-hidden="true"><i></i><i></i><i></i></div>',
    '      <a href="/" class="wordmark">Noa<span>CG</span><small>Studio</small></a>',
    `      ${renderSiteNav(path)}`,
    `      ${START_BUTTON}`,
    '    </header>',
  ].join('\n');
}

/** The footer for the page at `path`. */
export function renderSiteFooter(path) {
  const here = pagePath(path);
  const page = SITE_PAGES[here];
  if (!page) throw new Error(`site-nav: ${path} carries the site footer but is not in SITE_PAGES`);
  const list = ({ name, links }) => [
    '        <div>',
    `          <p>${name}</p>`,
    ...links.map((link) => `          <a href="${link.href}"${current(link.href, here)}${newTab(link)}>${link.label}</a>`),
    '        </div>',
  ];
  return [
    '<footer class="site">',
    '      <div class="lists">',
    ...SITE_FOOTER.flatMap(list),
    '      </div>',
    `      <span class="fm">NoaCG Studio &middot; ${page.name}</span>`,
    '      <span>Free, AGPL-3.0</span>',
    '    </footer>',
  ].join('\n');
}

/** A page's source with its header and footer markers replaced. */
export function renderSiteChrome(html, path) {
  return html
    .replace(SITE_HEADER_MARKER, () => renderSiteHeader(path))
    .replace(SITE_FOOTER_MARKER, () => renderSiteFooter(path));
}
