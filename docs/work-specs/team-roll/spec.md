# Team Roll: a credits roll a production fills from its own text file

Owner, 2026-12-01. Agreed in chat, one decision at a time.

## Why

A student production writes its credits as a text file: a team in capitals, the people in it on
the lines beneath, a blank line before the next team. To air it they had their Illustrator file
rebuilt by hand twice in two days, and the second export lost the rebuild. The catalog already
rolls a pasted list; it could not read capitals as teams, and no design opened on a logo.

## Goal

A catalog design, **cr14 Team Roll**, that takes that text file as it is and rolls it: opening
logo, teams over their people, closing logo stopping in the middle of the frame.

## Decisions

1. **Capitals mark a team only in a list with no other role mark** (no colon, semicolon, tab or
   pipe anywhere). A list using colons reads exactly as before. A line with no letters ("2026")
   stays a plain line. The rule lives in the shared parser, so every credits design and the
   imported-SVG credits read it.
2. **A catalog design**, not the production's imported SVG: it works for any production without
   an import.
3. **A new design in the production's look**: team and name at one size, team ExtraBold capitals,
   names SemiBold, white, centred, Manrope. Text size follows the Style panel's text size and
   graphic size like every catalog design.
4. **Two picture fields**, `Start logo` (f3) and `End logo` (f2), both on the design's one logo
   capability. In SPX they are file lists of the project's images. An empty start logo draws
   nothing.
5. **The closing logo rolls up with the list and stops in the middle** (`credits-box--ride-end`),
   rather than arriving as its own beat after the list has left. The opening logo rolls out
   with the first teams.

## Non-goals

Bold detection (a plain text file carries none). Changing any existing design's look or motion.
A start logo on other designs.

## Acceptance

- The parser test reads the production's list shape as teams and names, and a colon list as
  before (`scripts/credits-parser.test.mjs`).
- Every existing design emits the same HTML and CSS; only the shared JS moved
  (`node scripts/check-catalog-emit.mjs`).
- cr14 rendered with the production's episode 2 list: opening logo above the first team, every
  team bold and every name regular at one size, the closing logo and year stopped in the middle
  of the frame at the end of the roll.
- The catalog battery `npm run catalog:affected` prints passes, with cr14's baseline rows added.
