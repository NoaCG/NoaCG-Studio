# Walkthrough receipt: BEFORE phase A (2026-12-14)

The baseline for docs/work-specs/show-control-surfaces/spec.md, "Measure". Every phase A step and
the after receipt (AC-8) rerun the same script unchanged and compare against this file.

- **Command:** `npm run queue -- "npx playwright test --config=e2e/walkthroughs/walkthrough.config.ts" --cap 12`
  (job j-0012 on a cloud worker, 14 of 14 tests passed in 1.7 minutes; an earlier run at 574b60c
  gave the same counts).
- **Revision:** 03c2b31. Its product code is main's at 8b2836363; it differs only in the spec, the
  script, its config and the affected-spec planner's entry for the new folder.
- **Machine-readable copy:** walkthrough-baseline-2026-12-14.json, the same run.

## Reading

- **Leaving the order costs the planned selection, every time.** In all three shows the unexpected
  request, and taking it off again, moves the selection away from the cue the operator prepared:
  Out acts on the selected cue's graphic, and a shortcut only plays. The sports operator who set
  shortcuts airs the sponsor in one key but needs 3 presses and 2 pointer moves to take it off and
  get back (6.8 s estimated). A prepared title edit did survive the detour in the routine show.
- **Halftime starts by leaving the plan.** The pinned scorebug block has goals and the clock but no
  Out, so the scorebug's cue is selected to take it off.
- **Finding is scrolling.** At 1366x768 the election shows 14 of 60 rows. A planned candidate 40 rows
  down costs 14 wheel notches, and 11 more to get back (7.6 s and 6.4 s estimated).
- **A candidate in no cue rewrites a planned cue.** Choosing them in the planned cue's candidate menu
  changes that cue and its name; choosing the original person back leaves it named "Leo Virta · 02
  102" instead of "Leo Virta, Uusimaa". For the keyboard operator Space then takes nothing, because
  focus stays in the menu. Phase A does not address this; it is the spec's first follow-up.
- **Fit is fine today.** Every essential control (Take, Out, All out, PROGRAM, the selected cue, the
  candidate menu, the pinned scorebug block, its goal and score buttons) is above the fold at
  1366x768 with nothing scrolled, in all three shows.
- **Gate 1 cannot be read yet.** The page offers no "Pin cue", so the strip-capacity probe draws no
  chips; after AC-1 it measures 16 pinned cues against the fold.
- **The routine show is not the problem.** Running eight cues in order costs the operator who set it
  up one click and 15 keys (7.3 s estimated); the second operator, pointing at each row and Take,
  16 clicks (22.2 s).

## Limits

Nobody was timed: "Est. s" is a keystroke-level estimate from the counts (constants in
e2e/walkthroughs/_operator.ts) and "Wall ms" is the scripted operator, page reaction included. The
second operator scrolls toward a target as if they knew the direction, so hunting is a lower bound.
Scrolling inside a native drop-down is modelled at five options a notch (headless Chromium draws no
popup). The page is the offline build with nothing published, so "on air" means up on PROGRAM.

## Receipt

Columns: presses (keys + clicks), pointer moves (travel in px), wheel scrolls (+ modelled in a drop-down), decisions, estimated seconds for a person, scripted wall-clock milliseconds, the way the page offered, slips.

### Election night (60 cues, 120 candidates)

**1366x768, second operator**

| Task | Presses | Moves (px) | Scrolls | Decisions | Est. s | Wall ms | Way | Slips |
|---|---|---|---|---|---|---|---|---|
| Run six candidates in order | 12 (0 + 12) | 12 (4913) | 0 | 1 | 17 | 2440 | today | none |
| Unexpected request: a planned candidate far down (cue 52, Aino Example, Vaasa) | 2 (0 + 2) | 3 (1342) | 14 | 1 | 7.9 | 1512 | today | the selection left the planned cue Leo Virta, Uusimaa |
| Return to the planned candidate | 1 (0 + 1) | 2 (592) | 11 | 1 | 6 | 1129 | today | none |
| Unexpected request: a candidate in no cue (Emma Salo, district 05) | 3 (0 + 3) | 2 (788) | 0 + 9 | 2 | 7.3 | 728 | today | the planned cue Leo Virta, Uusimaa was rewritten to Emma Salo · 05 109 to air them |
| Return to the planned candidate, as planned | 4 (0 + 4) | 3 (864) | 0 + 9 | 2 | 8.6 | 410 | today | the planned cue still named Emma Salo · 05 109 and was set back by hand; the planned cue is now called Leo Virta · 02 102, not Leo Virta, Uusimaa |
| Take the count bug off, keep the planned candidate selected | 3 (0 + 3) | 4 (1327) | 3 | 2 | 8.3 | 1010 | today | the selection left the planned cue Leo Virta · 02 102 |
| **Total** | 25 | 26 | 46 | | 55.1 | | | 5 |

Above the fold with nothing scrolled: 6 of 6 essential controls. Rundown rows in view: 14 of 60. One-press moments outside the order: 3.

**1366x768, set it up**

| Task | Presses | Moves (px) | Scrolls | Decisions | Est. s | Wall ms | Way | Slips |
|---|---|---|---|---|---|---|---|---|
| Run six candidates in order | 12 (11 + 1) | 1 (518) | 0 | 1 | 6.1 | 951 | today | none |
| Unexpected request: a planned candidate far down (cue 52, Aino Example, Vaasa) | 2 (1 + 1) | 2 (737) | 14 | 1 | 7.6 | 1393 | today | the selection left the planned cue Leo Virta, Uusimaa |
| Return to the planned candidate | 1 (0 + 1) | 2 (417) | 11 | 1 | 6.4 | 1080 | today | none |
| Unexpected request: a candidate in no cue (Emma Salo, district 05) | 4 (1 + 3) | 2 (788) | 0 + 9 | 3 | 9.7 | 673 | today | Space took nothing: focus was still in the candidate menu; the planned cue Leo Virta, Uusimaa was rewritten to Emma Salo · 05 109 to air them |
| Return to the planned candidate, as planned | 4 (0 + 4) | 3 (864) | 0 + 9 | 2 | 8.6 | 340 | today | the planned cue still named Emma Salo · 05 109 and was set back by hand; the planned cue is now called Leo Virta · 02 102, not Leo Virta, Uusimaa |
| Take the count bug off, keep the planned candidate selected | 3 (1 + 2) | 3 (1031) | 3 | 2 | 8.1 | 966 | today | the selection left the planned cue Leo Virta · 02 102 |
| **Total** | 26 | 13 | 46 | | 46.5 | | | 6 |

Above the fold with nothing scrolled: 6 of 6 essential controls. Rundown rows in view: 14 of 60. One-press moments outside the order: 3.

**1920x1080, second operator**

| Task | Presses | Moves (px) | Scrolls | Decisions | Est. s | Wall ms | Way | Slips |
|---|---|---|---|---|---|---|---|---|
| Run six candidates in order | 12 (0 + 12) | 12 (5259) | 0 | 1 | 17 | 2567 | today | none |
| Unexpected request: a planned candidate far down (cue 52, Aino Example, Vaasa) | 2 (0 + 2) | 3 (1989) | 11 | 1 | 7.3 | 1539 | today | the selection left the planned cue Leo Virta, Uusimaa |
| Return to the planned candidate | 1 (0 + 1) | 2 (859) | 8 | 1 | 5.4 | 976 | today | none |
| Unexpected request: a candidate in no cue (Emma Salo, district 05) | 3 (0 + 3) | 2 (1770) | 0 + 9 | 2 | 7.3 | 546 | today | the planned cue Leo Virta, Uusimaa was rewritten to Emma Salo · 05 109 to air them |
| Return to the planned candidate, as planned | 4 (0 + 4) | 3 (1424) | 0 + 9 | 2 | 8.6 | 611 | today | the planned cue still named Emma Salo · 05 109 and was set back by hand; the planned cue is now called Leo Virta · 02 102, not Leo Virta, Uusimaa |
| Take the count bug off, keep the planned candidate selected | 3 (0 + 3) | 4 (2007) | 3 | 2 | 8.3 | 1049 | today | the selection left the planned cue Leo Virta · 02 102 |
| **Total** | 25 | 26 | 40 | | 53.9 | | | 5 |

Above the fold with nothing scrolled: 6 of 6 essential controls. Rundown rows in view: 22 of 60. One-press moments outside the order: 3.

**1920x1080, set it up**

| Task | Presses | Moves (px) | Scrolls | Decisions | Est. s | Wall ms | Way | Slips |
|---|---|---|---|---|---|---|---|---|
| Run six candidates in order | 12 (11 + 1) | 1 (803) | 0 | 1 | 6.1 | 962 | today | none |
| Unexpected request: a planned candidate far down (cue 52, Aino Example, Vaasa) | 2 (1 + 1) | 2 (1127) | 11 | 1 | 7 | 1774 | today | the selection left the planned cue Leo Virta, Uusimaa |
| Return to the planned candidate | 1 (0 + 1) | 2 (717) | 8 | 1 | 5.8 | 965 | today | none |
| Unexpected request: a candidate in no cue (Emma Salo, district 05) | 4 (1 + 3) | 2 (1770) | 0 + 9 | 3 | 9.7 | 428 | today | Space took nothing: focus was still in the candidate menu; the planned cue Leo Virta, Uusimaa was rewritten to Emma Salo · 05 109 to air them |
| Return to the planned candidate, as planned | 4 (0 + 4) | 3 (1424) | 0 + 9 | 2 | 8.6 | 440 | today | the planned cue still named Emma Salo · 05 109 and was set back by hand; the planned cue is now called Leo Virta · 02 102, not Leo Virta, Uusimaa |
| Take the count bug off, keep the planned candidate selected | 3 (1 + 2) | 3 (1709) | 3 | 2 | 8.1 | 871 | today | the selection left the planned cue Leo Virta · 02 102 |
| **Total** | 26 | 13 | 40 | | 45.3 | | | 6 |

Above the fold with nothing scrolled: 6 of 6 essential controls. Rundown rows in view: 22 of 60. One-press moments outside the order: 3.

### Routine rundown (18 cues)

**1366x768, second operator**

| Task | Presses | Moves (px) | Scrolls | Decisions | Est. s | Wall ms | Way | Slips |
|---|---|---|---|---|---|---|---|---|
| Run the first eight cues in order | 16 (0 + 16) | 16 (5973) | 0 | 1 | 22.2 | 3074 | today | none |
| Unexpected request: Liisa, the meteorologist, now | 2 (0 + 2) | 2 (1135) | 0 | 1 | 4 | 543 | today | the selection left the planned cue Strap: Jari Laine, doctor |
| Take her off and return to the prepared strap | 2 (0 + 2) | 2 (456) | 0 | 2 | 5.3 | 389 | today | none |
| **Total** | 20 | 20 | 0 | | 31.5 | | | 1 |

Above the fold with nothing scrolled: 6 of 6 essential controls. Rundown rows in view: 14 of 18. One-press moments outside the order: 1.

**1366x768, set it up**

| Task | Presses | Moves (px) | Scrolls | Decisions | Est. s | Wall ms | Way | Slips |
|---|---|---|---|---|---|---|---|---|
| Run the first eight cues in order | 16 (15 + 1) | 1 (542) | 0 | 1 | 7.3 | 1498 | today | none |
| Unexpected request: Liisa, the meteorologist, now | 2 (1 + 1) | 1 (535) | 0 | 1 | 3.7 | 411 | today | the selection left the planned cue Strap: Jari Laine, doctor |
| Take her off and return to the prepared strap | 2 (1 + 1) | 1 (185) | 0 | 2 | 4.7 | 198 | today | none |
| **Total** | 20 | 3 | 0 | | 15.7 | | | 1 |

Above the fold with nothing scrolled: 6 of 6 essential controls. Rundown rows in view: 14 of 18. One-press moments outside the order: 1.

**1920x1080, second operator**

| Task | Presses | Moves (px) | Scrolls | Decisions | Est. s | Wall ms | Way | Slips |
|---|---|---|---|---|---|---|---|---|
| Run the first eight cues in order | 16 (0 + 16) | 16 (6432) | 0 | 1 | 22.2 | 2916 | today | none |
| Unexpected request: Liisa, the meteorologist, now | 2 (0 + 2) | 2 (1333) | 0 | 1 | 4 | 580 | today | the selection left the planned cue Strap: Jari Laine, doctor |
| Take her off and return to the prepared strap | 2 (0 + 2) | 2 (502) | 0 | 2 | 5.3 | 311 | today | none |
| **Total** | 20 | 20 | 0 | | 31.5 | | | 1 |

Above the fold with nothing scrolled: 6 of 6 essential controls. Rundown rows in view: 18 of 18. One-press moments outside the order: 1.

**1920x1080, set it up**

| Task | Presses | Moves (px) | Scrolls | Decisions | Est. s | Wall ms | Way | Slips |
|---|---|---|---|---|---|---|---|---|
| Run the first eight cues in order | 16 (15 + 1) | 1 (833) | 0 | 1 | 7.3 | 1323 | today | none |
| Unexpected request: Liisa, the meteorologist, now | 2 (1 + 1) | 1 (740) | 0 | 1 | 3.7 | 524 | today | the selection left the planned cue Strap: Jari Laine, doctor |
| Take her off and return to the prepared strap | 2 (1 + 1) | 1 (185) | 0 | 2 | 4.7 | 190 | today | none |
| **Total** | 20 | 3 | 0 | | 15.7 | | | 1 |

Above the fold with nothing scrolled: 6 of 6 essential controls. Rundown rows in view: 18 of 18. One-press moments outside the order: 1.

### Sports show (16 cues, pinned scorebug)

**1366x768, second operator**

| Task | Presses | Moves (px) | Scrolls | Decisions | Est. s | Wall ms | Way | Slips |
|---|---|---|---|---|---|---|---|---|
| Goal for the home side, the prepared player stays selected | 1 (0 + 1) | 1 (557) | 0 | 1 | 2.7 | 308 | today | none |
| Unexpected request: the sponsor now | 2 (0 + 2) | 2 (1500) | 0 | 1 | 4 | 490 | today | the selection left the planned cue Player: Jari Koski (9) |
| Sponsor off, back to the prepared player | 2 (0 + 2) | 2 (371) | 0 | 2 | 5.3 | 491 | today | none |
| Halftime: scorebug off, halftime stats on | 4 (0 + 4) | 4 (1161) | 0 | 2 | 7.9 | 989 | today | the selection left the planned cue Player: Jari Koski (9) |
| Second half: halftime off, scorebug back, the next planned strap selected | 4 (0 + 4) | 4 (1236) | 0 | 3 | 9.3 | 815 | today | none |
| **Total** | 13 | 13 | 0 | | 29.2 | | | 2 |

Above the fold with nothing scrolled: 8 of 8 essential controls. Rundown rows in view: 14 of 16. One-press moments outside the order: 4.

**1366x768, set it up**

| Task | Presses | Moves (px) | Scrolls | Decisions | Est. s | Wall ms | Way | Slips |
|---|---|---|---|---|---|---|---|---|
| Goal for the home side, the prepared player stays selected | 1 (0 + 1) | 1 (557) | 0 | 1 | 2.7 | 241 | today | none |
| Unexpected request: the sponsor now | 1 (1 + 0) | 0 (0) | 0 | 1 | 2 | 73 | shortcut | none |
| Sponsor off, back to the prepared player | 3 (1 + 2) | 2 (1217) | 0 | 2 | 6.8 | 524 | today | the selection left the planned cue Player: Jari Koski (9) |
| Halftime: scorebug off, halftime stats on | 3 (2 + 1) | 1 (76) | 0 | 2 | 5 | 467 | shortcut | the selection left the planned cue Player: Jari Koski (9) |
| Second half: halftime off, scorebug back, the next planned strap selected | 5 (2 + 3) | 3 (963) | 0 | 3 | 10.5 | 879 | today | none |
| **Total** | 13 | 7 | 0 | | 27 | | | 2 |

Above the fold with nothing scrolled: 8 of 8 essential controls. Rundown rows in view: 14 of 16. One-press moments outside the order: 4.

**1920x1080, second operator**

| Task | Presses | Moves (px) | Scrolls | Decisions | Est. s | Wall ms | Way | Slips |
|---|---|---|---|---|---|---|---|---|
| Goal for the home side, the prepared player stays selected | 1 (0 + 1) | 1 (834) | 0 | 1 | 2.7 | 304 | today | none |
| Unexpected request: the sponsor now | 2 (0 + 2) | 2 (2029) | 0 | 1 | 4 | 443 | today | the selection left the planned cue Player: Jari Koski (9) |
| Sponsor off, back to the prepared player | 2 (0 + 2) | 2 (489) | 0 | 2 | 5.3 | 327 | today | none |
| Halftime: scorebug off, halftime stats on | 4 (0 + 4) | 4 (1182) | 0 | 2 | 7.9 | 897 | today | the selection left the planned cue Player: Jari Koski (9) |
| Second half: halftime off, scorebug back, the next planned strap selected | 4 (0 + 4) | 4 (1390) | 0 | 3 | 9.3 | 773 | today | none |
| **Total** | 13 | 13 | 0 | | 29.2 | | | 2 |

Above the fold with nothing scrolled: 8 of 8 essential controls. Rundown rows in view: 16 of 16. One-press moments outside the order: 4.

**1920x1080, set it up**

| Task | Presses | Moves (px) | Scrolls | Decisions | Est. s | Wall ms | Way | Slips |
|---|---|---|---|---|---|---|---|---|
| Goal for the home side, the prepared player stays selected | 1 (0 + 1) | 1 (834) | 0 | 1 | 2.7 | 247 | today | none |
| Unexpected request: the sponsor now | 1 (1 + 0) | 0 (0) | 0 | 1 | 2 | 144 | shortcut | none |
| Sponsor off, back to the prepared player | 3 (1 + 2) | 2 (1745) | 0 | 2 | 6.8 | 446 | today | the selection left the planned cue Player: Jari Koski (9) |
| Halftime: scorebug off, halftime stats on | 3 (2 + 1) | 1 (76) | 0 | 2 | 5 | 615 | shortcut | the selection left the planned cue Player: Jari Koski (9) |
| Second half: halftime off, scorebug back, the next planned strap selected | 5 (2 + 3) | 3 (963) | 0 | 3 | 10.5 | 895 | today | none |
| **Total** | 13 | 7 | 0 | | 27 | | | 2 |

Above the fold with nothing scrolled: 8 of 8 essential controls. Rundown rows in view: 16 of 16. One-press moments outside the order: 4.

### Pin strip capacity (election night, the dashboard gate's first test)

- 1366x768: 16 cues asked to be pinned, 0 chips drawn (the page offers no "Pin cue"); Take above the fold, Out above the fold.
- 1920x1080: 16 cues asked to be pinned, 0 chips drawn (the page offers no "Pin cue"); Take above the fold, Out above the fold.

