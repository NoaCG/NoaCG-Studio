# Phase 1: what was tried

2 January 2027, on a Linux cloud machine, against main 797a9df1. The scripts that are not in the repository were
run once by hand; the lasting tests are named at the end.

**AC-1, nothing looks different.** All 253 SVG files of the template library, `e2e/fixtures`, `docs/svg-samples` and
`public/docs/examples` went through the real import. One was refused (it is no
valid SVG). Of the other 252:

- 205 get names. Their output document at rest paints the same pixels as main's in Chromium 159, none is blank, and all 205
  change when their colors are set.
- 47 are held back because they remember a color: credits, rings, and boards with both a `write` and a `look` rule (phase 4). Their
  documents are byte for byte main's. None is held back for a script that looks at a color, or as unsure.
- Chromium 71.0.3578: 43 of the 205, and three fixtures with masks (a shared gradient, a `use` in a mask, a text as the mask):
  the same picture as main, recolored when told, and the mask keeps its shape when white becomes black.
- Catalog: 564 of 565 designs compose to main's bytes. The one that differs, `svg01`, is an imported drawing. Counted by the
  reviewer of the first finished version; the test for "is this an imported drawing" has not changed since.
- Values: of 300,000 made up `background`, `border`, `outline` and `fill` values, 12,766 different ones got a name. Chromium 159 and 71
  accept every one of those as it was written, so none hid a declaration behind it.
- Drawings built by the code of October, November and December 2026, 160 each: none held back by a line of our own, except nine
  credit rolls of October, which wait for phase 4 as all credits do.
- Time: 14 ms for the slowest drawing at first reading, then kept.

- In the middle of the entrance and after an Update with other values: every element of the 205 has the computed colors it has on
  main (fill, stroke, text color, gradient stops, backgrounds, borders). Pictures were not compared there.

**AC-2, a set color reaches the picture.** The export test paints an imported countdown, recolored, beside the same drawing with
the colors written in it: HTML overlay, CasparCG, SPX, OGraf and H2R differ by 0 pixels, a masked shape included. OGraf drawn frame by
frame too, which was #5461. The stage and the relay receiver are tried in a page. PREVIEW, PROGRAM, multiview and the published output
use that stage and that document; they can be walked through once there is a box to press (phase 2).

**AC-3, a color interrupts nothing.** All 205 on the output stage, each told a color 150 ms into its entrance, and again 80 ms after new
values: of 431 animations running at those moments none ended, started again or went back, and `update()` ran 0 times. Main, on a
quarter of them, ended 4 and ran `update()` every time. A countdown that was running went on from where it was, and after Out
and a new Take it started from its full time, as on main. Pictures frame by frame were not compared, and behind the exported controller
only that `update()` is left alone.

**AC-4, old and new.** Main's own reader, given a look with a drawn color, applies its place, size and accent and drops the drawn color.
Main's record keeps the drawn color through edits of the place and of the accent. Two outputs side by side and the restart of one belong to
phase 2, where the page says what each shows.

**Transparency.** One color at 100%, 75% and 25%, written as hex, `rgba()` and `hsl()`, in Chromium 159 and 71: each is painted as
without names, takes its own new color with its own transparency, and is the drawn one again when the color is taken away.

**Not tried:** a real CasparCG, and the Mac. Moved to phase 2, where an operator can set a color: the exported controller's two monitors and
a color for a single cue, a package exported, imported and exported again with OGraf's check of its files, a color while a clock is
paused, was adjusted or has ended, two outputs side by side, and the restart of one. The export test allows 1,000 pixels of difference;
the 0 above is what was measured.

**Lasting tests:** `scripts/paints.test.mjs`, `scripts/paints-page.test.mjs`, the colors test in
`scripts/svg-import-passes.test.mjs`, and the styled export test in `e2e/playout-adjust-documents.spec.ts`.
