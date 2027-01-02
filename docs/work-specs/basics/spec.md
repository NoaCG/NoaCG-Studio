# Basics: the graphics every show needs, one press away

## Problem

A person who opens NoaCG for a real show needs a name, a clock, a line of text, a ticker, a score and
an end credits roll before they need a design. Today the way to each goes through the wizard, the
library or an import. Creator has a plain set of eight called Basics; Studio has no equivalent, and
Basics has no clock, ticker, score or credits.

## Goal

Mirko, 31 December 2026: basic graphics, "nothing fancy", that work in any show, quick to bring in
from the plus button without searching or importing; their colours change with the colour picker in the
production page; and a starter pack that somebody with no graphics can open and go live with.

One set, named Basics, in Studio and in Creator, from one source.

## Requirements from Mirko

- Countdown and timer, always there from the plus button.
- Lower third: one block for the name, one for the title, nothing else. Left or right side. Enter makes
  a second line in either. A long name fills the picture to the safety margins, then wraps.
- A text box that grows with its text, usable for one still page of credits.
- A ticker that scrolls. End credits that roll and can be relied on. A title for the show.
- A score for two sides: two names, two numbers, at the top, points added by a press.
- A starter pack: open it, change the words, go live.

## Choices made here, open to change

- Fourteen graphics: the eight of Creator's Basics (Name, Two names, Topic, List, Corner, Title,
  Starting soon, Thank you) and six new ones (Countdown, Timer, Text, Ticker, Score, End credits).
  Name is the improved one, with side and second lines.
- A new first look, Blue: deep blue and white, Archivo. It is the first line of `LOOKS` in
  `packs/basics/parts/assemble.mjs`, the only place that says where the set starts. Black and white, Green,
  Red and Yellow on dark are one press away. A show with colours of its own keeps them.
- The plus menu opens with one entry for the set, "Basic graphics…". It lists every graphic with its picture,
  to tick several and add them in one go, or to add all. What the menu holds today follows, unchanged.
- The set has a version, kept in its file and not shown. A show keeps the copy it was given.
- It is the set Creator has, made whole, and not one more set. Its clocks, credits rules, ticker and
  button machinery are those of the catalog.
- Plain shapes: straight corners, words in the middle of their plate by the height of the capitals, a tall
  accent never cut.
- One more choice on each graphic that lies over the picture, "Behind the words": a box, a soft shadow, or
  nothing. Without a box the letters are the lighter of the look's two inks. The shadow keeps them clear over
  a bright picture. End credits have it in "Behind the names", with a full and a see-through colour.
- Long words: a line grows sideways, then takes a second row, then gets smaller. A single word never
  breaks in the middle while smaller letters can keep it whole, also when the text size is set larger. List shows every line there is room for: its
  panel gets wider before the letters get small, and the cue's panel says so when lines are left out. In Two
  names, a short name leaves its room to a long one.
- The colours have a short way from the page: the panel of a selected cue opens Setup, Look.
- Add gives each picked graphic and a cue, where the menu's other entries put one, and selects the first.
  It puts nothing on air.
- One that the show already has gets another cue, with the sample text, when it is ticked. "Add all" leaves it
  out, so a live score never gets a second cue that way.
- Timer comes up at 0:00 and runs from its Start button, as the match clocks do. Starting at the Take
  is left out: its start would live in one page only, so a reload or a second screen would disagree.
- Each graphic has a place in the order of layers, back to front: Ticker 40, Text 42, List 44, Topic 46,
  Two names 48, Name 50, Title 52, Countdown 54, Timer 56, Score 58, Corner logo 60, Thank you 70,
  Starting soon 72, End credits 74. So a full screen covers the small ones, in whatever order they were
  added, and none of them shares a layer with a graphic of the user's, which start at 20. If a layer is
  taken, the graphic gets the next free one above it.
- With a folder open for new cues, the cue goes into the folder and is selected there.
- An empty rundown offers the starter show and fills this show; Home makes a new one.
- Countdown holds 0:00 at zero, or shows the words typed for that moment. It never counts below zero.
- The source is `packs/basics/parts`. Today it reads three shared files from `creator/src/basics` and
  patches them. Phase 1 copies them here, so neither program changes the other's set. Creator's copy is
  made from this one in the last phase.

## Non-goals

- New visual designs, sport rules, more than two sides, tables.
- A colour picker of its own: Setup, Look does this for a whole production.
- One graphic that turns itself from wide to upright.
- Changes to any graphic that people already have.

## What stays unchanged

- Take, Update, Next, Out, layers, and what is on air when a graphic is added.
- The order and the meaning of the menu's present entries, and their keys.
- Saved shows and exports. A graphic added from Basics is the show's own copy; a later version of
  Basics never changes it.
- Creator, until its phase.

## Failure cases that decide the design

1. **A graphic of the user's with the same name.** `addGraphicToShow` replaces a graphic of the same
   name in the show. A user's own "Name" must never be replaced by a press on a tile. A Basics graphic
   has a fixed identity of its own, stored where a library graphic has its link, never its name. It
   holds both ways: a library "Name" added after the Basics one must not replace it either, and the
   Basics one must not pick up the saved entries of a library graphic with its name. The later of the
   two gets the next free name. A graphic that is there gets a cue by `addShowCue`, never a second
   `addGraphicToShow`, which would put the original back.
2. **A Basics graphic the user has edited.** Another press adds a cue on the edited one. It never puts
   the original back.
3. **The press comes while the same graphic is on air.** Nothing on air moves, reloads or changes.
4. **Two presses fast, or two people at once.** Two cues and one graphic from one person; two people at
   once may give two graphics, never a lost one.
5. **No connection.** The graphics are fetched after the page is idle and kept, so they are
   there without a connection from then on. When one cannot be had the page says so and adds nothing.
6. **A sample name on air.** The names of Name and Two names are added to `src/control/samplePeople.ts`,
   so a Take of an untouched one asks first. The question looks at a whole field, so it cannot see a
   name inside the credits: the sample credits are therefore compared as a whole, and the question says "These are the sample
   credits" instead of printing them.
7. **The output reloads.** Countdown goes on from the right time (`src/model/countRecovery.ts`). Timer
   goes on from its origin. Ticker starts its belt again. End credits today jump to their last words,
   because a reload lays the graphic at the end of its entrance: seen in the working examples. In
   Studio's output they must go on from where the roll was, and stand at the end if it had ended. The
   output's report carries no roll today; it gets the moment the roll began and its speed, and when the
   speed changes in the middle, the place and the moment of the change. Preview, Program and every
   output read the same report. A downloaded file starts its roll again. Designs people already have
   share the script and are looked at in an issue of their own.
8. **An update during the credits.** A corrected letter shows at once where it is, as in the other
   credits designs. The roll does not jump or start over, also when rows are added or removed below the
   picture; when they are added above it, the rows in the picture stay where they are.
9. **Changing the side, the place or the box while on air.** Nothing happens until Update, and then it is
   there, as with every other field: what the operator sends is never held back. No entrance plays again.

## Hard cases every graphic is tested with

- A name of 60 and of 200 letters; two lines typed with Enter; one word longer than the picture is wide.
- Finnish, Polish and Vietnamese letters, Cyrillic, Greek. Letters outside those (Arabic, Hebrew,
  Chinese, Japanese, Korean, Thai) come from the computer's own typeface: readable on an ordinary
  computer, and right to left where the script is.
- Right side, with all of the above. A ticker and a name up together; a bright picture behind; a spelling
  corrected on air, which must not play the entrance again; an update during the entrance.
- No title, no heading, no label: its plate is absent, not empty.
- Credits of 3, 150 and 600 rows, a row of 90 letters, a list with no roles, an empty list.
- Text of 1,700 letters: smaller down to a readable limit, never outside the safety margins.
- Countdown from 90 minutes, with a start time, a start time already past, zero reached off air, zero
  and ten minutes past it, minutes added at zero.
- Score of 0, 9 to 10, 199, one side's name empty, both names long; a point added on air and off air.
- A dark and a light accent colour, and an accent equal to the panel: letters stay readable.
- Output reloaded during a countdown, a running timer, a roll, and at zero.
- 1920 x 1080 and 3840 x 2160 pages; the upright set is phase 7. A production has no shape of
  its own today, so the menu can't tell a wide one from an upright one before that.
- CasparCG 2.3 (an old browser engine, so no newer script or styles) and OBS, Studio's own output, SPX,
  the downloaded HTML file.

## Acceptance criteria

### AC-1: The graphics a show needs arrive in one go

From an empty or a full show, + Add and "Basic graphics…" open a list of the set. The ticked ones, or all of
them, come in with one press, a cue on each, the first selected and in preview, within one second on a
computer that has loaded the page. Until 2 January 2027 each was a tile of the menu itself. Rules:
picker-rules.md. Proven in an existing journey of the production page.

### AC-2: A press never takes anything from the user

Failure cases 1 to 5 hold. Node tests for the rule; one browser test for a graphic of the same name on air.

### AC-3: The menu stays usable

By keyboard, with a screen reader's names, at 270 px and on a short window, in the present order after
the entry of the set. No graphic in its list needs a hover to be understood.

### AC-4: The words fit

The hard cases for letters and length hold for each graphic of the phase, measured by position in the
page, not by picture alone. Each graphic states its smallest letters and its greatest height. No word is
ever cut without a sign: when a text does not fit at the smallest size, the cue's panel says so before
the Take, and the Take is still allowed. The panel has that note for graphics that answer
`noacgTextOverflow`; each Basics graphic answers it.

### AC-5: One place for colour and typeface

Setup, Look reaches every Basics graphic with accent, text, panel and typeface, and letters stay readable.

### AC-6: The clocks tell the truth

Countdown and Timer keep the right time to within a second through a reload, a hidden page and an
update, on Studio's output. At zero nothing goes on by itself.

### AC-7: The credits roll to the end and can be relied on

They start below the picture, end with the last words standing, keep an even speed, show every row once,
take a correction without a jump, and in Studio's output go on after a reload from where they were to
within half a second of roll, before and after a change of speed, and after the end.

### AC-8: Points are counted once

A press on +1 adds one, also ten fast ones: on air from the graphic's card, and from a dashboard button
also off air (dashboard-pages/quick-rules.md Q5). Off air the card refuses it, as for every graphic, and
the number is changed in the cue. A press sends the new total today, so of
two people pressing in the same instant one can be lost. That is accepted here, for one scorer, and
written in the show's guide; when a press becomes a true addition elsewhere, Score follows.

### AC-9: It works outside Studio

Each graphic of the phase passes `noacg validate`, and plays, updates and goes out in CasparCG, OBS and
SPX, with the version written in the receipt.

### AC-10: The starter show

From Home and from an empty rundown, one press gives a show with the Basics that exist, in running
order, ready to publish. It is one of the ready shows, not a new kind of thing. Rules: start-rules.md.

### AC-11: Upright shows get upright graphics

In an upright show the same tiles give graphics drawn for 1080 x 1920, with margins for phone apps.

### AC-12: One set in both programs

Creator's Basics and Studio's are the same files, and a check fails when they part.

## Phases

Each is complete by itself and one pull request, in this order.

1. **Name and Countdown, and the menu.** AC-1 to AC-6 and AC-9 for these two. The menu shows only the
   tiles that exist. High risk: it adds to a show that may be on air. One test runs on a published show:
   add, Take, seen in the output while another graphic stays up.
2. **End credits.** AC-3 to AC-5, AC-7, AC-9. High risk: it changes what the output reports.
3. **Timer, Text, Title, Ticker.** AC-3 to AC-6, AC-9. Significant.
4. **Score.** AC-3 to AC-5, AC-8, AC-9. Significant.
5. **Corner logo, Starting soon, the other four, and "More basics...".** AC-3 to AC-5, AC-9. The four
   are fetched when "More basics..." is first opened, then kept. Significant.
6. **The starter show.** AC-10, with all of them. Then the list in the plus menu, in place of the tiles and
   "More basics...": AC-1, AC-3, picker-rules.md. High risk.
7. **Upright.** AC-4, AC-11.
8. **Creator.** AC-12. After Creator's first release, in its own turn.

Phases 1 to 4 touch `CueRundown.tsx` and little of `ProductionPage.tsx`, which the dashboard's work
touches too: one of them at a time.

After phase 6, and not a condition for any of them: the time a person who has never used NoaCG needs from
an empty account to the first right picture in a real output, with what stopped them on the way.
Publishing and the output's address are part of it. What it finds becomes work of its own.

## Risks

- **Size.** One graphic with its typefaces and script is about 260 kB; the whole set is several MB. The
  page itself carries only names and drawings of the tiles; the rest comes when it is idle. Phase 1
  measures saving and publishing with ten of them, and shares the typeface files if that is slow.
- **Two Basics.** Until phase 8 Creator has eight and Studio more. Names and colours agree, so a show
  moved from one to the other looks the same.
- **Many shows look alike.** The start is a real colour because many keep whatever comes first. The other
  looks and the colour picker are the way out.
- **Two presses more for one graphic.** The list is a step behind the menu. It pays from the second graphic on.

## Phase notes

A possible later step: "Check my show", one list of outputs, missing devices and sample names left in.
Phase 3: the word in front of the ticker stands at the foot of the picture, below the title-safe line, so
`noacg validate` warns about it. That is the look that was chosen; Adjust moves it up where a screen crops.

Working examples of the seven new or changed graphics are in `packs/basics/parts`.
