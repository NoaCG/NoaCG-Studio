# Graphics packs — downloadable, finished, ready to operate

A **graphics pack** is one downloadable file (`<name>.noacgpack.json`) carrying several
FINISHED templates that install as one production: graphics pooled, playout layers set, a
prepared cue rundown seeded. Nothing needs the editor — import, publish (or export), operate.
It exists beside the wizard catalog, not inside it: a pack ships complete work, the catalog
ships starting points, and the two share no generator code.

**Decided 2026-10-02 (owner): Community packs, the wizard's third category.** The template
workflow has three categories - Templates, Kits, Community packs. A community pack is a
finished package people install and use at once and cannot modify; the community makes and
shares them, each shared pack is reviewed (automatic checks, then a NoaCG admin) before anyone
else sees it, and NoaCG seeds the shelf first. Browse's top control offers it as the third
answer beside one graphic and a whole kit; Install runs `installPack`. This SUPERSEDES the
2026-09-24 line that the studio lists no shipped packs: finished packages, NoaCG's seeds
included, are listed - on the wizard's Community packs shelf, not on the Productions import
card. Record, acceptance criteria and the next slice (share, review, takedown):
`docs/work-specs/community-packs/spec.md`.

**Decided 2026-09-24 (owner), still standing for the import card.** The Productions import
card lists NO shipped packs; it is only the door for packages made OUTSIDE the studio, above
all by a coding agent (`noacg pack`), and for productions exported as packs. Uutishuone and
Fight Night stay in the repo as pack files (and as the pack specs' fixtures) until they are
rebuilt as ordinary wizard kits. To revert, restore `public/packs/index.json` and the list in
`ProductionsSection.tsx` from the commit that made this change.

## The format (v1)

```jsonc
{
  "format": "noacg-pack",        // the marker parsePack refuses without
  "version": 1,                  // newer versions are refused with an upgrade message
  "name": "Uutishuone",          // becomes the production's name
  "description": "…",
  "graphics": [
    {
      "name": "Uutishuone ticker",   // pool identity — unique within the pack
      "type": "ticker",              // a real TemplateType
      "layer": 10,                   // playout layer 1–100 (back = low)
      "accentColor": "#7dd3fc",      // optional: the rundown colour of all its cues (#rrggbb)
      "html": "…", "css": "…", "js": "…",   // the complete template (definition inside the HTML)
      "assets": [{ "path": "images/x.png", "data": "data:…" }],  // optional, inlined
      "resolution": { "width": 1920, "height": 1080 },           // optional (default 1080p)
      "fps": 50,                                                 // optional
      "cues": [{ "label": "Avaus", "values": { "f0": "UUTISET" }, "note": "…" }]
    }
  ]
}
```

`fields`/`settings` are never carried separately — they are parsed from the
`SPXGCTemplateDefinition` inside the HTML, the same source-of-truth rule as everywhere else.
The first cue REPLACES the auto-seeded default cue; the rest append in order.

**The whole-show rundown (optional, additive).** A pack may carry ONE top-level `cues` list
instead of per-graphic cues — the same cue shape plus a `graphic` name reference:

```jsonc
"cues": [
  { "graphic": "Fight bug", "label": "Round 1 - bug up", "values": { "f2": "1" } },
  { "graphic": "Round card", "label": "Round 1 card" },
  { "graphic": "Fight bug", "label": "Round 2 - bug up", "values": { "f2": "2" } }
]
```

Per-graphic cues can only append in pool order; a real show walk INTERLEAVES graphics (bug
up, round card, stats, bug again), which only one ordered list can express. It installs
through `model/shows.ts setShowCues` (one write); a pool graphic the rundown never names
keeps a seeded default cue at the end, so nothing becomes unreachable in the rundown. A file
carrying BOTH forms is refused. A pack without the list behaves exactly as before.

**A cue's length (optional, additive).** A cue in either form may carry `"duration": 8`: seconds on air, 0.5 to
86400, then the graphic goes out by itself (`src/model/cueLength.ts`). A length that cannot be read refuses the
file. A timed end that takes the next cue is `"ends": { "after": 8, "then": "next" }` instead (or `"out-next"`: Out
and next cue), never beside `duration`; a build from before it installs that cue as manual. A cue may also carry
`"delayMs"`, 0 to 10000, its delay in an All together folder, and `"handOrdered"`, the ids of its lists that keep the order they stand in although
their graphic declares a rule. These are for the top-level rundown only. A file is
refused when install would put another row after a cue that takes the next one: install adds a row at the end for each
graphic without a cue, and a folder gathers its cues.
`noacg pack` and the save door take `duration` only.

A production export writes all three. An ending loses its Next, and the export says so, where the import would take a
cue the production never did: before a cue with typed OGraf data, or last when a graphic has no cue.

**A cue's shortcut and typed OGraf data (optional, additive).** A cue of the top-level rundown may carry `"hotkey"`, its
keyboard shortcut (`src/model/cueShortcuts.ts`), and `"typed"` and `"typedArgs"`, its typed values and its actions'
arguments (`src/model/ografTyped.ts`). A graphic whose data an OGraf package declares carries that as `"ograf"`. A
key the shortcut dialog refuses, typed data this version cannot read, or typed values on a graphic that declares none
refuse the file. Ctrl with R, Page Up or Page Down is the exception: the dialog no longer gives it, and a file that has it
still opens. A build from before them installs the cue with its plain `values` and no shortcut. An export leaves
out what its own import would refuse, and names it.

Cues that are not graphics (server items, OSC, HTTP and MIDI) are not carried, and the export says so.
Nor are tables, the dashboard, linked data sources and audience questions: the export names each, and that
"Duplicate production" keeps them (#5410).

**Folders and pins (optional, additive; show-control-surfaces AC-6).** Beside the top-level
rundown a pack may carry the folders and pins its operator needs, by cue label and folder name:

```jsonc
"folders": [{ "name": "Breaks", "cues": ["Sponsor", "Halftime"], "mode": "together" }],
"pins": [{ "cue": "Sponsor" }, { "folder": "Breaks" }, { "graphic": "Scorebug" }]
```

A pinned cue or folder is a chip on the pin strip with its own Play and Out. A pinned graphic keeps its
live controls under the monitors whatever cue is selected (docs/work-specs/pinned-live-controls/spec.md);
it must be a graphic of the production. A build from before graphic pins refuses the file.

A label names a cue of the production as installed: the rundown's rows by label, then the default
row (labelled with the graphic's name) of each graphic the rundown never names. A label or folder
name that matches nothing, or more than one, refuses the pack naming it and every match; so does a
cue in two folders, a folder name used twice, `mode: "through"` (Play through takes clips and
audio) and folders or pins without the top-level rundown. `mode` is `manual` (One by one, the
default) or `together` (All together). Install makes each folder with New folder from selection
(its cues gather where the first of them stands), then pins in the order given, after the rundown
and the production data. A folder is never written collapsed: that is per browser. A pack with
folders or pins installs only as a new production. The one rule is `src/model/productionHandover.ts`;
the CLI's copy (`cli/src/handover.ts`) is held to it by `scripts/production-handover.test.mjs`.
A production export writes them too, and says which it had to leave out (`packHandover`).

**The export half.** Any production round-trips: `buildPack(show)` serializes the live
records back into this shape (rundown as the top-level list), downloadable from the
production export dialog ("Graphics pack (.noacgpack.json)") — so the format is how whole
productions are shared, not only how shipped packs arrive.

**The community pack stamp (optional, additive).** A graphic installed from the Community packs
shelf carries `fromPack` on its library record (`{ id, version, author, name }`), which locks its
design (docs/work-specs/community-packs/spec.md AC-5). The export writes it on that graphic's
entry, and an import stamps the new record from it, so the lock and the production's credit line
survive Export then Import. Install from the shelf stamps every graphic with the shelf's own id,
whatever a file entry says. The stamp lives on the record and in this file, never inside the
template: the SPX, OGraf and CasparCG exports stay plain templates.

**Recipe entries and a brand (optional, additive).** A graphic entry may name a catalog design
instead of carrying code, and a pack may carry one brand as data:

```jsonc
"graphics": [
  { "name": "Speaker", "recipe": { "type": "lower-third", "design": "lt11", "palette": "ivory", "font": "inter",
    "values": { "name": "Anna Andersson", "title": "Pastor" } }, "layer": 20 }
],
"cues": [{ "graphic": "Speaker", "label": "Anna", "values": { "f0": "Anna Andersson", "f1": "Pastor" } }],
"brand": { "id": "<look id>", "name": "Church", "look": { "palette": { … }, "fontId": "inter", "customFont": null, "logo": { "path": "images/mark.png", "data": "data:image/png;base64,…" } } }
```

`values` use the type's LOGICAL keys (the catalog index's field keys); cues use SPX ids as
everywhere else (a type's keys compile to `f0..fN` in declaration order). `installPack` builds
each recipe with `templates/types/recipeTemplate.ts` (the bridge scaffold's own function), applies
the brand to every graphic with `applyLookToTemplate`, points the production at the look when the
installing account has one of that id, then validates as for any graphic. This is what the remote
MCP connector sends (docs/REMOTE_MCP_PLAN.md, key decision 5): the server never runs graphic code.

**The production's data (version 3).** A pack may carry the production's seed tree, its shared
bindings and its live candidate collections, and a rundown cue may carry its candidate
(docs/work-specs/playout-election-package/spec.md, E7.2a):

```jsonc
"version": 3,
"data": { "external": { "election": { "summary": { "status": "Preliminary" } } } },
"bindings": { "Count bug": { "f1": "external.election.summary.status" } },
"collections": [{ "v": 1, "id": "candidates", "sourceId": "election", "schemaRevision": 1, "graphic": "Candidate card",
  "from": "candidates", "key": ["district", "candidate"], "fields": { "f0": { "from": "name" } } }],
"cues": [{ "graphic": "Candidate card", "label": "Aino", "selection": { "v": 1, "recipe": "candidates", "key": ["02", 101] } }]
```

The version is 3 whenever any of these is present, so an older build refuses the file rather
than installing candidate cues as plain ones; a v1 or v2 file carrying them is refused too. Every
recipe is read with `control/sourceMapping.ts` `readCollectionRecipe` and every candidate passes
the selection writer's own check (`selectionWriteError`) before anything installs; the install
writes the seed (and starts the live tree from it), the bindings, then the recipes with the cues'
candidates in one write (`model/shows.ts setShowSelections`). No source is carried: a connector,
its address and any key stay out, so an imported production connects its source again
explicitly. `buildPack` writes all of it from the production. The shipped example is
`packs/election-rehearsal` (built to `public/packs/election-rehearsal.noacgpack.json`, with its
`INSTALL.md` and starter files beside it).

## The three pieces

- **`src/packs/graphicsPack.ts`** — the owner: `parsePack` (refuse-with-reason, never coerce),
  `validatePack` (every graphic through `validation/validateTemplate` — the ONE export gate),
  `installPack` (the shared `model/templateSet.ts` save path + layers + cues, every durable
  write claimed).
- **The door** — Home → Productions → the "Import a package" card: pick a `.noacgpack.json`
  (from `noacg pack --out` or a production export) and it installs as a production and opens it.
  No shipped pack is listed there (see the 2026-09-24 decision above). A package an agent SENT
  with `noacg pack --save` needs no file: it waits above the grid under "Waiting to install"
  with its own Install button (`docs/AGENT_SAVE.md` §7) and goes through the same installer.
- **The Community packs shelf** — the wizard's Browse step, third option
  (`wizard/steps/CommunityPacks.tsx`). It reads `public/packs/community/index.json` and installs
  a listed pack through the same installer, then opens the production. The seeds are FILE
  sources under `packs/community/<slug>/` (`manifest.json` with an `author`, a `preview.webp`,
  one folder per graphic with `template.html`/`style.css`/`logic.js` and an optional `fonts/`
  folder that rides along as inlined assets), assembled by `scripts/build-production-pack.mjs`
  with the same refusals as Fight Night, in `npm run build`. A seed is converted from an agent
  package with `noacg validate` (gate + bench) and then `noacg pack --out`, whose reader is the
  studio's own; the pack's files are that output split back into sources. The first seed is
  the Pub Quiz from the 2026-10-02 design-quality walk.
- **The shipped pack(s)** — sources as readable `.mjs` modules under `scripts/packs/<pack>/`,
  assembled by `scripts/build-news-pack.mjs` into `public/packs/` (git-tracked, served at
  `/packs/…`). The build refuses on: missing definition, missing SPX entry points, ES5
  violations in template JS (CasparCG 2.3 CEF), inline-hidden field holders, non-`fonts/`
  url() references. Edit a source, re-run the build, commit both.

## Uutishuone (the first pack)

Six graphics, one voice — a modern public-broadcaster news look (violet era; the palette,
mark and wording are our own), bundled Outfit, Finnish sample content:

| Graphic | Type | Layer | Notes |
|---|---|---|---|
| Uutishuone ticker | ticker | 10 | white bottom bar, rotating headlines (one textarea, one per line), live HH.MM clock; `next()` = skip |
| Uutishuone bug | bug | 20 | rounded-square mark + channel word + live clock, top right, always-on |
| Uutishuone name strap | lower-third | 30 | two-tier identifier; empty role collapses its tier |
| Uutishuone headline | lower-third | 31 | pill label (UUTISET / SÄÄ / SUORA…) docked on the headline container |
| Uutishuone endboard | fullscreen | 85 | full-frame close, manual out |
| Uutishuone opener | transition | 90 | full-frame stinger, clears ITSELF (own GSAP timer — the SPX `out` setting is not honoured by the cloud output) |

Rotator, not marquee, on purpose: a rotator survives live edits (`update()` re-reads the
list and holds its index — editing headlines on air never restarts the loop), and its
timers are killable GSAP calls the render clock can drive.

## Fight Night (the second pack)

Twelve graphics, one look — a combat-sports package (carbon/steel, one signal-orange accent,
Archivo + Saira, fictional promotion and fighters), with a ready-to-run three-bout rundown
that uses the top-level cue list (rounds interleave the bug, round cards and stats). Sources
are FILE-BASED — `packs/fight-night/<graphic>/{template.html,style.css,logic.js}` +
`manifest.json` — assembled by `scripts/build-production-pack.mjs` (same gates as the news
builder; runs in `npm run build`, so the emitted JSON can never go stale). Full plan and
element inventory: `docs/FIGHT_NIGHT_PACK_PLAN.md`; pinned by `e2e/production-pack.spec.ts`.
The fight bug's round clock counts down from its field, starts on Take, stops at 0:00 and
re-syncs when the operator types a new time + ✎ Update.

## Operating it (the demo walk)

1. Home → **Productions** → Import a package → **Import a package file…** →
   `public/packs/uutishuone.noacgpack.json` → the production page opens with all ten cues.
2. Take the **bug** cue, then the **ticker** cue — both stay up (each graphic has its own
   layer). Take the **opener** — it plays and clears itself.
3. Walk the name straps and headlines with ↑/↓ + Take; each replaces the previous on its
   layer while ticker and bug stay on air.
4. Live edit: select the ticker cue, edit the headlines textarea or the label, press
   **✎ Update** — the bar re-reads in place, no re-animation.
5. On air for real: **Publish** (signed in) and load the production's output URL in
   CasparCG/OBS/vMix — or **Export** the production to any target, controller included.
