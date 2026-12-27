# The user's brand in a graphic

- **Where to take it from**: the files they gave first, then their website: the colours and
  `font-family` in its stylesheet and its logo file (often an SVG in the header). Fetch them; a
  page you cannot read is a gap to report, not a guess to make.
- **The logo** is copied into `images/` (an SVG over a PNG), referenced relatively, and placed
  where the design gives it room, on a surface it reads on. When the operator may need another
  logo (a sponsor, an opponent), it is a `filelist` field. Logos that differ (a white one, a dark
  one, a full-colour one) share ONE treatment the design already has, the same in every slot: the
  graphic's own surface, or a soft glow or outline it draws. Never a box of its own around each
  logo, and never boxes of different colours: a viewer sees tiles stuck onto the graphic. The
  validator does not check that an `images/` file exists, so see the logo in the frames.
- **A font** is bundled into `fonts/` with `@font-face` only when its licence allows that (an open
  licence such as the OFL most Google Fonts carry, with the licence text copied beside it). `noacg
  fonts` lists the faces NoaCG already ships; `noacg fonts add "<family>" <dir>` (the tool's
  `fonts` verb, with `font` and `path`, where it has one) does the rest for a Google font (files,
  licence, `@font-face`) and refuses one whose licence it cannot check. A
  commercial font: ask the user for its files and their licence, or use a close free font and say so.
- **Report it** in the final report, the one with the links, even when an earlier message said
  it: the colours, fonts and logo you used and where each came from (a colour the user named is
  theirs, not the logo's); what you could not use and why, or that you used all of it; and for a
  logo or crest that is not plainly the user's own, that it belongs to its owner, so the user
  needs the right to show it on air.
