# Number and time formats in Connect data

Issue: [#3876](https://github.com/NoaCG/NoaCG-Studio/issues/3876). Parent:
[playout-api-mapping](../playout-api-mapping/spec.md), whose recipe already carries a `format` per
value (`RecipeFormat`, `src/model/productionData.ts`) and whose evaluator
(`src/control/sourceMapping.ts`) applies it. Only a mapping written by hand can use one today.

## Problem

An operator who connects a field to a JSON source cannot say how a number or a time is written.
`225000` and `2026-12-23T18:14:00Z` go on air as the provider sends them.

## Owner requirements (2026-12-23)

- The choices start from the operator's own browser language and time zone.
- Only a raw time is formatted without asking. Everything else stays as sent until the operator
  picks a format: a number can be a year or an ID.
- A time starts with a colon, `20:14`, in every language. The Finnish `20.14` is one pick away.
- The 12-hour clock, `8:14 PM`, is a choice and never the start.
- Existing graphics and connections do not change by themselves.

## Rules

- **R1. One place decides.** A format is chosen in the Connect review and saved in the recipe with
  its explicit locale and time zone. The browser is asked only for the choices offered and the
  start; no reader, output, colleague or server ever uses its own locale or zone.
- **R2. One format per value.** A format belongs to the source's value (its leaf), as the recipe
  has it. Every field connected to that value shows the same text, and the review names the other
  graphics a changed format reaches.
- **R3. The start.** A value nothing in the production was connected to before this review, that
  is a time with its zone (`INSTANT` in the evaluator), starts as the time of day with a colon in
  the operator's zone. The start is saved with the fixed locale `en-GB`, because a browser's own
  can write a dot (`fi-FI`, `da-DK`) or other digits (`ar-EG`). Every other new value starts as
  sent, and so does a time on a field the graphic has no visible element for: its script may read
  the raw time. The formats are offered there.
- **R4. Only into text a viewer reads.** A field that takes the value rather than shows it gets it
  as sent: one the graphic reads and never draws (`noacg-data-source`, an SPX `hidden` field; the Start time of a
  countdown counts to exactly such a raw time, and would read `20:14` in the playing computer's
  zone), a number, choice or colour field (a number field reads `225.000` as 225), and a field an
  OGraf manifest types. One value is one text for all its fields, so when any field on it is one of
  these, in any graphic, no format is offered or started. Connecting such a field to a value that
  has a saved format is refused, and the review says why. When no field that shows it is left on
  the value, the format goes instead.
- **R5. What is saved stays.** A value already connected, with or without a saved format, keeps
  its stored output unless the operator picks another format in this review, and evaluates to the
  same text. A saved format that is none of the offered choices is offered as it is, and stays
  offered while others are tried.
- **R6. What is offered.** A format is offered for a finite JSON number or a time with its zone
  and nothing else; text that looks like a number stays text. A list's column follows the same
  rules, each in its own place (one key can be read twice, as a date and as a time): offered when every record the list can show, its limit aside, holds one kind of
  value there (one that does not fit holds the whole list), and started when the list did not read it before. A
  bracket (`config.adapter`) has no recipe outputs, so nothing is offered while one is on.
- **R7. Same words before and after.** The review's PREVIEW is the shared evaluator's own output,
  so what is confirmed is what each later read writes. A browser language the evaluator does not
  take (`es-419`) is reduced to one it does (`es`), else `en-GB`.
- **R8. Read before written.** A build that can save a new kind of format goes live only after a
  build that reads it is live in production, because a page refuses a recipe with a key it does not
  know and holds every field of that source at its last value. That page may hold the source's
  reading lease, so every output of the production would hold with it. Once such a format can be
  saved, production does not roll back past the build that reads it.

**When a changed format of a value on air shows.** A source NoaCG reads itself writes whatever
differs from its last write, so within one interval of saving (30 s by default). A source an agent
reads changes at its next unchanged read, at most 15 s apart, or with the provider's next change if
that is sooner (migration 0187). The review says "on air at the next read" for both.

## Phases

One pull request each. The next starts when the last one's criteria hold on `main` and it is
deployed to production (R8).

1. **Single values, and reading the 12-hour clock.** The control for numbers and times with the
   start of R3; the evaluator reads `hours: 12` beside a time's locale, zone and `show`, and no
   control writes it yet (R8). The election runbook loses its console step. AC-1 to AC-5.
2. **The 12-hour clock** as a choice for times and for dates with a time. AC-6.
3. **The columns of a list**: the same control per column, with the same rules. A column of a new
   list starts as R3 says. AC-7.

## Acceptance criteria

### AC-1: An operator formats a number from the page alone

`225000` is offered as `225 000`, `225,000`, `225.000` in the operator's language first, and as
sent, with its decimals beside it. PREVIEW and the row show the pick before connecting, and the
saved recipe evaluates to the same text. When the sample's own value reads the same in two formats
(`225`, `12/12/2026`), each choice also shows a value that tells them apart.
Layer: `scripts/value-formats.test.mjs`, and one journey in `e2e/production-api-mapping.spec.ts`.

### AC-2: A raw time starts readable, and only a raw time

On a new connection `2026-12-23T18:14:00Z` starts as `20:14` in Helsinki, in a Finnish, English
and American browser alike; `20.14`, a date, date and time, as sent and another zone are picks. A
number, plain text and a time without its zone start as sent. The browser languages `es-419`,
`da-DK` and `ar-EG` start as `20:14` and save. A countdown's Start time, a number field (`de-DE`
would write `225.000`) and an OGraf typed field are offered nothing, keep the value as sent, and
cannot be connected to a value with a saved format. Layer: the same two files.

### AC-3: Nothing saved changes by itself

Opening and saving a review unchanged keeps every stored output, and every value evaluates to the
same text: one without a format stays without, a saved format and its fallback stay. A `fi-FI` time still evaluates to
`20.14`. Another graphic already connected to the value keeps it as sent.
Layer: `scripts/connector-review.test.mjs` and `scripts/source-mapping.test.mjs`.

### AC-4: The election figures are set up from the page

`docs/work-specs/playout-election-package/rehearsal.md` step 2 has no console command, and the
page can write formats that evaluate to `225,000` and `20:14` for its votes and count time.
Layer: `scripts/value-formats.test.mjs` for the figures; the runbook is read.

### AC-5: This build reads a 12-hour time

`hours: 12` evaluates to `8:14 PM` for `en-US`, with a plain space on every runtime; any other value of `hours`, or `hours` on a format that shows no time, is refused by name.
Layer: `scripts/source-mapping.test.mjs`.

### AC-8: The review says when a changed format airs

For a value already showing: "at the next read" for a source NoaCG reads, "at the provider's next
change" for an agent's. Layer: the journey in `e2e/production-api-mapping.spec.ts`.

### AC-6: The 12-hour clock is a choice

`8:14 PM` is offered in every browser and is the start in none, alone and after a date. A browser
whose language writes the 12-hour clock its own way (`8:14 pm` in Australia) is offered that too.
Layer: `scripts/value-formats.test.mjs`, and the journey in `e2e/production-api-mapping.spec.ts`.

### AC-7: A list's column takes a format

A schedule's start-time column shows `20:14`; the other columns, the filter, the sort and the limit
stay as they are. Layer: `scripts/value-formats.test.mjs`, and the journey in
`e2e/production-api-mapping.spec.ts`.

## Not part of this work

Clock graphics (the playing computer's clock), vote count text (the graphic's own language), dates
in the app itself, Google Sheets and news feeds (their values arrive as text), and applying a
changed format on air at once (#1679).

## Risks

- A whole number in the sample whose later values have decimals is rounded to the decimals picked.
  The decimals are shown beside the format for that reason.
- The server and the browser can carry different language data. The recipe names the locale, both
  use `Intl`, and a locale one of them cannot format is refused rather than replaced.
- A formatted time holds its last text when the provider later sends an empty text or `TBD`, where
  the value as sent would clear or show it. The evaluator already works so for every format; a
  source NoaCG reads names the value and the reason on its line, an agent gets them in its answer.

- One record of a list whose time becomes empty or `TBD` after it was formatted holds the whole
  list at its last rows, and the source's line says which value. A list as sent would show it.
- The end credits design that reads a schedule's times (`cr05`) knows `20:14`, `20.14`
  and `8:14 PM` (#4008). It takes a 12-hour mark in another script (`8:14 μ.μ.`) as part of the
  item, and a graphic made before #4008 takes `PM` so too. PREVIEW shows it. Other end
  credits split names at commas, so `225,000` or `23/12/2026, 20:14` beside a name draws as two; PREVIEW shows that too.
- An imported graphic can hold a field in a visible-looking element inside a hidden one, or format
  the text in its own script. The review cannot see that; PREVIEW shows the result before Connect.

## Phase notes

**Before phase 1.** An independent review of this spec agreed with corrections, all taken: R3's
fixed locale, R4's number, typed and shared fields, R6's bracket, R7's reduced language, R8's
deployed gate, when a changed format airs, and the last risk. None changes what the owner decided.

**After phase 1** (#4004). The review, the picks and the refusal are one pure function,
`reviewFormats` in `src/control/valueFormats.ts`; phase 3 extends that, not the component. A
source is read by the server or by an open production page, so R8's gate leaves one case: a
production page opened before phase 1 and never reloaded. If it holds a source's reading lease when
a 12-hour format is saved elsewhere (a colleague's page, the operator's second tab), every field
of that source keeps its last value and the source's line turns amber ("the mapping cannot be
used"), until the old page is reloaded or closed.
