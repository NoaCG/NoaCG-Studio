# Search: how noacg.studio gets found

## Why

Owner, 2026-12-03: "I don't think we have thought at all about search engine optimization." People
who look for HTML graphics templates, OGraf, a playout system for their broadcast or CasparCG
should find NoaCG, and so should people who search for a product like ours by name. Owner ruling:
comparison pages may name other products, factually and fairly, saying what each does well and
attacking none. Public text is plain, with no hype and no em dashes. Serves the North Star in
`docs/GOALS.md`: NoaCG is free, and the goal is to be useful and widely used.

## Goal

Each search below has one page on noacg.studio that answers it, every public page is technically
sound for search engines and link previews, NoaCG is listed where this audience looks for tools,
and the owner can see in Search Console which searches bring people in.

## Non-goals

- Paid ads, bought links, link exchanges, keyword stuffing, invented ratings or reviews.
- Pages written only for search engines. Every new page must be useful to a reader who lands on it.
- Changing the app (`/app`) beyond its head tags.
- Claims about another product that its own public pages do not support.

## Keyword groups and the page that answers each

Volumes are not measured yet (no Search Console data); the groups come from the product's
features and from phrases seen in forums and listings. Step 2 replaces guesses with data.

| Group | Example searches | Page |
|---|---|---|
| Brand | noacg, noacg studio | `/` |
| Broadcast graphics software | free broadcast graphics software, live graphics in browser, html5 broadcast graphics, lower third maker | `/`, `/app` |
| HTML graphics templates | lower third html template, html broadcast template, obs lower third, vmix lower third html, live scoreboard overlay obs | `/templates` hub (step 4), `/templates/<slug>` (one page per catalog design), `/svg-templates` |
| OGraf | ograf, ebu ograf, ograf template, ograf editor | `/ograf` |
| CasparCG | casparcg html template, casparcg client, casparcg graphics, casparcg templates free | `/casparcg` (step 5), `/tools#bridge` |
| Playout and control | graphics playout software, rundown graphics, stream deck lower third, bitfocus companion graphics | `/`, `/tools` |
| AI route | ai broadcast graphics, make lower thirds with claude code | `/tools` (CLI) |
| Another product by name | spx graphics alternative, singular live alternative, loopic alternative, h2r graphics alternative, ograf studio | `/compare` and `/compare/<product>` (step 6) |

Products people search for in this space (research 2026-12-03, sources to be re-read before a
page names them): SPX Graphics (github.com/TuomoKu/SPX-GC), Loopic (loopic.io), Singular.live,
H2R Graphics, CasparCG and its clients (casparcg.com/docs/downloads/server-client), Sofie,
Viz Flowics, Holographics, OGraf Studio by Zero Density (github.com/zerodensity/ograf-studio),
SuperFly's OGraf DevTool and ograf-server. NoaCG exports to several of them, so a page is as much
"use them together" as "compare".

## Decisions

- **D1. One list of public pages.** `SITE_PAGES` in `scripts/site-nav.mjs` already drives the top
  bar and footer; the sitemap is now built from it, so a new public page cannot be left out.
- **D2. Each page writes its own title, description and share tags.** A test pins that every
  public page has them, that no two pages share a title or description, and that the canonical is
  the page's own clean URL. No shared template injects them, so a page's words stay readable in
  its own file.
- **D3. Structured data on the landing only, facts only:** Organization, WebSite and
  SoftwareApplication (free offer, web browser). No ratings or reviews; there are none to report.
- **D4. robots.txt blocks only `/api/`.** `/output`, `/bridge` and `/join` stay crawlable so a
  crawler sees their noindex header; a robots.txt block would hide it.
- **D5. A searched topic gets its own path, not a `#section` of `/docs`.** The docs page switches
  guides by hash (`src/docs/docs.ts`), and a hash is not a separate page to a search engine.
- **D6. Comparison pages live at `/compare/<product>`**, are static HTML in `SITE_PAGES`, cite the
  other product's own pages in the pull request, and are re-checked when a fact in them may have
  changed (pricing, outputs).

## Steps

Each step lands on its own.

### AC-1: Technical basics on every public page (step 1)

Every page in `SITE_PAGES` and `/app` has a unique title and description, a canonical, Open Graph
tags with an absolute image, `og:site_name` and a Twitter card. Template pages carry the same
share tags. `robots.txt` allows everything but `/api/` and points at the sitemap; the sitemap
lists every public page, the editor and every template page. The landing has parseable
structured data. Public pages carry their text in the HTML, readable without JavaScript. Checked
by Node tests in `scripts/site-nav.test.mjs` and `scripts/prerender.test.mjs`; the PR reports a
crawl of the built `dist/`.

### AC-2: Measuring starts (step 2, owner action, in parallel with the rest)

The owner verifies noacg.studio in Google Search Console (a DNS record at the domain host) and
submits `https://noacg.studio/sitemap.xml`; Bing Webmaster Tools imports from it. After four weeks
a baseline is recorded: indexed pages, top queries per keyword group, and pages with impressions
but few clicks. That list sets the order of steps 3 to 8; the review repeats monthly. Only the
domain owner can do the verification and grant access.

### AC-3: Existing pages fit their keyword group (step 3)

Titles, descriptions and first headings of `/`, `/tools`, `/docs`, `/svg-templates` and `/ograf`
name the searches in the table in plain words (for example the Tools page title names CasparCG
and Companion, not only "Tools").

### AC-4: Template pages are linked, not orphans (step 4)

A `/templates` hub in `SITE_PAGES` lists every catalog design by category and links each
`/templates/<slug>` page; each template page links its category neighbours and the hub; the
landing and `/svg-templates` link the hub. Each template page gets its own preview image instead of
the shared landing shot. Today these pages are reachable only through the sitemap.

### AC-5: A CasparCG page (step 5)

`/casparcg` says in plain words how to make CasparCG HTML templates with NoaCG, how to play them
(export, or NoaCG Playout through NoaCG Bridge) and which CasparCG versions are tested, with links
to the docs and the Tools page. It is in `SITE_PAGES` and the sitemap.

### AC-6: Fair comparison pages (step 6)

A `/compare` page and one page per product, first SPX Graphics, then OGraf Studio, Loopic,
Singular.live and H2R Graphics. Each says what the other product does well, what NoaCG does, and
how to use them together where NoaCG exports to it. Every claim about the other product links its
own public page, read by the author of the page; the PR lists those links. No attacks, no
superlatives.

### AC-7: An OGraf explainer (step 7)

`/ograf` explains what EBU OGraf is, which tools play it and how NoaCG exports it, so the page
answers "what is ograf" and not only "ograf template".

### AC-8: Listings and links (step 8)

NoaCG is listed or proposed in: the repository README and GitHub topics (broadcast-graphics,
casparcg, ograf, obs, lower-thirds); the Companion module's own README and the Bitfocus module
list; the EBU OGraf project (github.com/ebu/ograf issues or the HTML Graphics working group);
the CasparCG wiki's tools and clients lists (casparcg.com/docs/wiki) and a post on
casparcgforum.org; the OBS forum resources; AlternativeTo, next to the products above. Each
listing is a plain description with a link, posted once.
