# Static prerender

`scripts/prerender.mjs`, run after `vite build` as part of `npm run build`. It writes real
HTML into `dist/` so the catalog is crawlable:

- `dist/templates/<slug>/index.html` - one page per catalog design
- `dist/sitemap.xml` - every public page in `SITE_PAGES` (scripts/site-nav.mjs), the editor and every template page
- `dist/robots.txt` - allow everything but `/api/`, plus the sitemap pointer

The templates hub (`/templates`, `templates.html`) lists every design by category and links each
template page; each template page links up to eight neighbours in its category and back to the
hub, so no template page is reachable only through the sitemap. The hub's list comes from the same
catalog loader and renderer (`renderTemplatesHub`), filled in by the generated-pages plugin in
`vite.config.ts` in the dev server and in the build.

## Preview pictures

Each design's share card and hub card is `public/template-previews/<variant id>.jpg`, 1200x630:
the design settled on its own sample text and framed on the graphic, the way the `/ograf` page
and the app's thumbnails show it. A browser makes them, so they are captured and committed rather
than built: `node scripts/template-previews.mjs --missing` (dev server up) takes the designs
without one, `--only=<ids>` re-takes designs whose look changed. `scripts/prerender.test.mjs`
fails while a design has no picture; until then its pages fall back to the landing's on-air shot.

The hub shows over 500 of them, and the host refuses requests that come too fast. So
`src/hub/template-pictures.js`, inlined on both kinds of page, asks only for the pictures near the
screen, a few at a time, and asks again for a refused one after a pause. Without JavaScript they are
ordinary lazy images. `vercel.json` lets a browser keep a picture for a day, so a re-taken picture
can take that long to reach someone who saw the old one.

Growth-plan backlog item 4 (`docs/GROWTH_EXECUTION_PLAN.md` §2/§9). The problem it solves is
stated there: the app is a Vite SPA, so every crawler asking for a template gets the same
empty shell, and a shared link shows nothing until JavaScript runs.

## Where the content comes from

The app's own catalog, loaded through Vite's SSR module loader - never a hand-kept list
beside it. A design added to the catalog gets its page on the next build, and a page can
never describe a design that no longer exists.

It reads the **variant descriptors** (`variantsFor`), not the richer `templateMeta()`. That
is deliberate and worth not "fixing": `templateMeta()` derives its field schema by actually
BUILDING each template, which calls `DOMParser` and therefore needs a browser. The
alternatives were a DOM dependency (against root `AGENTS.md` non-negotiable 3) or a headless
browser inside the build. A marketing page needs neither - name, description, category,
style family, line capacity, logo support and default motion are all declared on the variant
already.

If a page ever needs the true built field schema, that is the moment to reconsider - and the
honest options are a browser step or a Node-safe metadata split, not a silent guess.

## Slugs are a public contract

A page's URL is the thing other sites link to, so slugs must be stable, not merely unique.
Base slug is the design name, hyphenated. A name collision appends the **variant id**
(`score-bug-lt02`), never a counter - so adding a design can never renumber, and therefore
never break, a URL that already shipped. `scripts/prerender.test.mjs` pins exactly that.

## The origin

Absolute URLs (canonical, `og:url`, sitemap) use `SITE_ORIGIN`, defaulting to
`https://noacg.studio`. Vercel sets the variable explicitly for preview and production builds
so generated metadata always names the public origin.

## The per-design deep link

Every page's call to action (and the footer's "Open the editor") links to
`/app#/new/<variantId>` rather than the bare `/app` - `appLink()` builds it from the same
variant the page describes. `#/new` is the app's existing hash route for the creation wizard
(`src/app/router.ts`); the optional trailing segment is the variant id, read by
`CreationWizard`'s open effect and resolved through `variantById` (`src/templates/catalog.ts`).
A resolving id preselects that design and drops the wizard straight onto its Fields step - the
same patch `BrowseStep`'s card click applies - so the visitor still walks Fields, Style and
Animation before anything is created; the link only saves them from re-finding the design in
Browse. **No project is created by following the link** - Finish (Open in the editor / Export)
is still the one place that happens.

An id that fails to resolve - missing, retired from the catalog, or a hand-edited URL - is not
treated as an error: the wizard just opens at Entry, exactly as a bare `#/new` always has. Since
a slug's variant id is appended only on a name collision (see above), an id embedded in an old
page's link stays valid for as long as that variant exists in the catalog; removing a variant
degrades its old deep links to Entry rather than a crash.

## Known gaps

- **No picture of the graphic.** The page describes a broadcast design in words only. For a
  visual product that is the biggest weakness of the surface, not a nicety - it is the same
  work as the OG images below, and both wait on rendering previews in CI.

- **No per-template OG image.** Every page shares the landing screenshot. Real per-design
  images mean rendering 386 previews in CI - a separate slice with its own cost, and the
  same job as the missing on-page preview above.
- **The gallery is still signed-in only** (growth backlog item 3). These pages describe
  catalog designs, which need no account; community-published templates are not prerendered.

## Tests

`scripts/prerender.test.mjs` (in `npm run build`, also `npm run test:prerender`) covers the
things that fail SILENTLY - producing a file that looks fine and is worthless:

- the sitemap declares the `sitemaps.org` namespace (the plural; a crawler discards the
  whole file otherwise - this was wrong on the first run and is why the test exists);
- slugs stay readable and stable when a later design collides on name;
- catalog text is escaped everywhere it lands, including the attribute-valued `og:title`
  where a raw quote would break out of the markup;
- every page carries title, description, canonical, the OG trio and a link to the app;
- a data-driven design says so rather than claiming zero text lines.
