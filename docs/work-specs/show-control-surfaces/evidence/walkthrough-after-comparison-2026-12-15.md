# After receipt and dashboard gate (AC-8)

**Dashboard gate: not open.** Gate 1 needs both a show with more than 15 one-press triggers at once and a strip that pushes Take, Out or itself below the fold at 1366x768. Neither holds: the most one-press moments outside the order in any show is 4 (sports; election 3, routine 1), and with 16 election cues pinned at 1366x768 all 16 chips are drawn with Take, Out and the strip above the fold (0 px below). Gate 2 is not started: it needs the owner to ask for a prototype.

## What was measured

- After: `walkthrough-after-2026-12-15.md` and `.json`, main at b6c4b71d (AC-1 to AC-5 and AC-7 landed), walkthrough script, config and tasks unchanged, all 14 runs green.
- Before: `walkthrough-baseline-2026-12-14.md` and `.json` (#3614).
- The after counts (presses, moves, scrolls, decisions, estimate, way, slips, fold, capacity) equal the AC-7 receipt's exactly; only the scripted wall-clock milliseconds differ. So the result repeats across two runs.
- Limits as in every receipt: nobody was timed (the estimate stands in), the second operator scrolls as if they knew the direction, a drop-down's scrolling is modelled at five options a notch, and the page is the offline build.

## Summary

| Show, 1366x768 | Operator | Presses | Est. s | Slips |
|---|---|---|---|---|
| Election night | set it up | 26 → 51 | 46.5 → 37.5 | 6 → 5 |
| Election night | second operator | 25 → 50 | 55.1 → 51.4 | 5 → 4 |
| Sports show | set it up | 13 → 8 | 27 → 21.4 | 2 → 0 |
| Sports show | second operator | 13 → 8 | 29.2 → 21.4 | 2 → 0 |
| Routine rundown | both | unchanged | unchanged | unchanged |

- Election: presses rise because the find types part of the cue's name (10 to 19 keys a find) where the baseline scrolled 14 and 11 wheel notches; wheel scrolls go from 28 to 0 and the estimate falls. The count bug comes off with one chip press, not three, with the planned candidate kept.
- Sports: the sponsor, halftime and second-half moments go by pin chip and pinned block Out; 8 presses instead of 13 and no slips (was 2).
- Still left: airing a candidate in no cue rewrites the planned cue (2 slips in each election run, unchanged). This is the spec's first follow-up (searchable pickers, airing a candidate without rewriting a cue), not a dashboard need.
- Essential controls above the fold: all of them at both sizes, before and after. The count grows where the page grew: election 6 → 7 (the find box), sports 8 → 9 (the pin strip), routine 6.
- Strip capacity: the baseline could not pin (0 of 16 chips); after, 16 of 16 at both sizes, all above the fold.

## Per task, before → after

A single value means unchanged. Scrolls are wheel + modelled drop-down notches.

### Election night (60 cues, 120 candidates)

**1366x768, second operator** (one-press moments outside the order: 3)

| Task | Presses | Moves | Scrolls (wheel + modelled) | Est. s | Slips | Way |
|---|---|---|---|---|---|---|
| Run six candidates in order | 12 | 12 | 0 + 0 | 17 | 0 | today |
| Unexpected request: a planned candidate far down (cue 52, Aino Example, Vaasa) | 2 → 19 | 3 → 2 | 14 + 0 → 0 + 0 | 7.9 → 9.5 | 1 | today → find |
| Return to the planned candidate | 1 → 11 | 2 → 1 | 11 + 0 → 0 + 0 | 6 → 5.9 | 0 | today → find |
| Unexpected request: a candidate in no cue (Emma Salo, district 05) | 3 | 2 | 0 + 9 | 7.3 → 7.7 | 1 | today |
| Return to the planned candidate, as planned | 4 | 3 | 0 + 9 | 8.6 | 2 | today |
| Take the count bug off, keep the planned candidate selected | 3 → 1 | 4 → 1 | 3 + 0 → 0 + 0 | 8.3 → 2.7 | 1 → 0 | today → pin chip |
| **Total** | 25 → 50 | 26 → 21 | 46 → 18 | 55.1 → 51.4 | 5 → 4 | |

**1366x768, set it up** (one-press moments outside the order: 3)

| Task | Presses | Moves | Scrolls (wheel + modelled) | Est. s | Slips | Way |
|---|---|---|---|---|---|---|
| Run six candidates in order | 12 | 1 | 0 + 0 | 6.1 | 0 | today |
| Unexpected request: a planned candidate far down (cue 52, Aino Example, Vaasa) | 2 → 19 | 2 → 0 | 14 + 0 → 0 + 0 | 7.6 → 6.7 | 1 | today → find |
| Return to the planned candidate | 1 → 11 | 2 → 0 | 11 + 0 → 0 + 0 | 6.4 → 4.4 | 0 | today → find |
| Unexpected request: a candidate in no cue (Emma Salo, district 05) | 4 | 2 → 1 | 0 + 9 | 9.7 → 9 | 2 | today |
| Return to the planned candidate, as planned | 4 | 3 | 0 + 9 | 8.6 | 2 | today |
| Take the count bug off, keep the planned candidate selected | 3 → 1 | 3 → 1 | 3 + 0 → 0 + 0 | 8.1 → 2.7 | 1 → 0 | today → pin chip |
| **Total** | 26 → 51 | 13 → 6 | 46 → 18 | 46.5 → 37.5 | 6 → 5 | |

**1920x1080, second operator** (one-press moments outside the order: 3)

| Task | Presses | Moves | Scrolls (wheel + modelled) | Est. s | Slips | Way |
|---|---|---|---|---|---|---|
| Run six candidates in order | 12 | 12 | 0 + 0 | 17 | 0 | today |
| Unexpected request: a planned candidate far down (cue 52, Aino Example, Vaasa) | 2 → 19 | 3 → 2 | 11 + 0 → 0 + 0 | 7.3 → 9.5 | 1 | today → find |
| Return to the planned candidate | 1 → 11 | 2 → 1 | 8 + 0 → 0 + 0 | 5.4 → 5.9 | 0 | today → find |
| Unexpected request: a candidate in no cue (Emma Salo, district 05) | 3 | 2 | 0 + 9 | 7.3 → 7.7 | 1 | today |
| Return to the planned candidate, as planned | 4 | 3 | 0 + 9 | 8.6 | 2 | today |
| Take the count bug off, keep the planned candidate selected | 3 → 1 | 4 → 1 | 3 + 0 → 0 + 0 | 8.3 → 2.7 | 1 → 0 | today → pin chip |
| **Total** | 25 → 50 | 26 → 21 | 40 → 18 | 53.9 → 51.4 | 5 → 4 | |

**1920x1080, set it up** (one-press moments outside the order: 3)

| Task | Presses | Moves | Scrolls (wheel + modelled) | Est. s | Slips | Way |
|---|---|---|---|---|---|---|
| Run six candidates in order | 12 | 1 | 0 + 0 | 6.1 | 0 | today |
| Unexpected request: a planned candidate far down (cue 52, Aino Example, Vaasa) | 2 → 19 | 2 → 0 | 11 + 0 → 0 + 0 | 7 → 6.7 | 1 | today → find |
| Return to the planned candidate | 1 → 11 | 2 → 0 | 8 + 0 → 0 + 0 | 5.8 → 4.4 | 0 | today → find |
| Unexpected request: a candidate in no cue (Emma Salo, district 05) | 4 | 2 | 0 + 9 | 9.7 → 10.1 | 2 | today |
| Return to the planned candidate, as planned | 4 | 3 | 0 + 9 | 8.6 | 2 | today |
| Take the count bug off, keep the planned candidate selected | 3 → 1 | 3 → 1 | 3 + 0 → 0 + 0 | 8.1 → 2.7 | 1 → 0 | today → pin chip |
| **Total** | 26 → 51 | 13 → 7 | 40 → 18 | 45.3 → 38.6 | 6 → 5 | |

### Routine rundown (18 cues)

**1366x768, second operator** (one-press moments outside the order: 1)

| Task | Presses | Moves | Scrolls (wheel + modelled) | Est. s | Slips | Way |
|---|---|---|---|---|---|---|
| Run the first eight cues in order | 16 | 16 | 0 + 0 | 22.2 | 0 | today |
| Unexpected request: Liisa, the meteorologist, now | 2 | 2 | 0 + 0 | 4 | 1 | today |
| Take her off and return to the prepared strap | 2 | 2 | 0 + 0 | 5.3 | 0 | today |
| **Total** | 20 | 20 | 0 | 31.5 | 1 | |

**1366x768, set it up** (one-press moments outside the order: 1)

| Task | Presses | Moves | Scrolls (wheel + modelled) | Est. s | Slips | Way |
|---|---|---|---|---|---|---|
| Run the first eight cues in order | 16 | 1 | 0 + 0 | 7.3 | 0 | today |
| Unexpected request: Liisa, the meteorologist, now | 2 | 1 | 0 + 0 | 3.7 | 1 | today |
| Take her off and return to the prepared strap | 2 | 1 | 0 + 0 | 4.7 | 0 | today |
| **Total** | 20 | 3 | 0 | 15.7 | 1 | |

**1920x1080, second operator** (one-press moments outside the order: 1)

| Task | Presses | Moves | Scrolls (wheel + modelled) | Est. s | Slips | Way |
|---|---|---|---|---|---|---|
| Run the first eight cues in order | 16 | 16 | 0 + 0 | 22.2 | 0 | today |
| Unexpected request: Liisa, the meteorologist, now | 2 | 2 | 0 + 0 | 4 | 1 | today |
| Take her off and return to the prepared strap | 2 | 2 | 0 + 0 | 5.3 | 0 | today |
| **Total** | 20 | 20 | 0 | 31.5 | 1 | |

**1920x1080, set it up** (one-press moments outside the order: 1)

| Task | Presses | Moves | Scrolls (wheel + modelled) | Est. s | Slips | Way |
|---|---|---|---|---|---|---|
| Run the first eight cues in order | 16 | 1 | 0 + 0 | 7.3 | 0 | today |
| Unexpected request: Liisa, the meteorologist, now | 2 | 1 | 0 + 0 | 3.7 | 1 | today |
| Take her off and return to the prepared strap | 2 | 1 | 0 + 0 | 4.7 | 0 | today |
| **Total** | 20 | 3 | 0 | 15.7 | 1 | |

### Sports show (16 cues, pinned scorebug)

**1366x768, second operator** (one-press moments outside the order: 4)

| Task | Presses | Moves | Scrolls (wheel + modelled) | Est. s | Slips | Way |
|---|---|---|---|---|---|---|
| Goal for the home side, the prepared player stays selected | 1 | 1 | 0 + 0 | 2.7 | 0 | today |
| Unexpected request: the sponsor now | 2 → 1 | 2 → 1 | 0 + 0 | 4 → 2.7 | 1 → 0 | today → pin chip |
| Sponsor off, back to the prepared player | 2 → 1 | 2 → 1 | 0 + 0 | 5.3 → 2.7 | 0 | today → pin chip |
| Halftime: scorebug off, halftime stats on | 4 → 2 | 4 → 2 | 0 + 0 | 7.9 → 5.3 | 1 → 0 | today → pinned block Out, pin chip |
| Second half: halftime off, scorebug back, the next planned strap selected | 4 → 3 | 4 → 3 | 0 + 0 | 9.3 → 8 | 0 | today → pin chip |
| **Total** | 13 → 8 | 13 → 8 | 0 | 29.2 → 21.4 | 2 → 0 | |

**1366x768, set it up** (one-press moments outside the order: 4)

| Task | Presses | Moves | Scrolls (wheel + modelled) | Est. s | Slips | Way |
|---|---|---|---|---|---|---|
| Goal for the home side, the prepared player stays selected | 1 | 1 | 0 + 0 | 2.7 | 0 | today |
| Unexpected request: the sponsor now | 1 | 0 → 1 | 0 + 0 | 2 → 2.7 | 0 | shortcut → pin chip |
| Sponsor off, back to the prepared player | 3 → 1 | 2 → 1 | 0 + 0 | 6.8 → 2.7 | 1 → 0 | today → pin chip |
| Halftime: scorebug off, halftime stats on | 3 → 2 | 1 → 2 | 0 + 0 | 5 → 5.3 | 1 → 0 | shortcut → pinned block Out, pin chip |
| Second half: halftime off, scorebug back, the next planned strap selected | 5 → 3 | 3 | 0 + 0 | 10.5 → 8 | 0 | today → pin chip |
| **Total** | 13 → 8 | 7 → 8 | 0 | 27 → 21.4 | 2 → 0 | |

**1920x1080, second operator** (one-press moments outside the order: 4)

| Task | Presses | Moves | Scrolls (wheel + modelled) | Est. s | Slips | Way |
|---|---|---|---|---|---|---|
| Goal for the home side, the prepared player stays selected | 1 | 1 | 0 + 0 | 2.7 | 0 | today |
| Unexpected request: the sponsor now | 2 → 1 | 2 → 1 | 0 + 0 | 4 → 2.7 | 1 → 0 | today → pin chip |
| Sponsor off, back to the prepared player | 2 → 1 | 2 → 1 | 0 + 0 | 5.3 → 2.7 | 0 | today → pin chip |
| Halftime: scorebug off, halftime stats on | 4 → 2 | 4 → 2 | 0 + 0 | 7.9 → 5.3 | 1 → 0 | today → pinned block Out, pin chip |
| Second half: halftime off, scorebug back, the next planned strap selected | 4 → 3 | 4 → 3 | 0 + 0 | 9.3 → 8 | 0 | today → pin chip |
| **Total** | 13 → 8 | 13 → 8 | 0 | 29.2 → 21.4 | 2 → 0 | |

**1920x1080, set it up** (one-press moments outside the order: 4)

| Task | Presses | Moves | Scrolls (wheel + modelled) | Est. s | Slips | Way |
|---|---|---|---|---|---|---|
| Goal for the home side, the prepared player stays selected | 1 | 1 | 0 + 0 | 2.7 | 0 | today |
| Unexpected request: the sponsor now | 1 | 0 → 1 | 0 + 0 | 2 → 2.7 | 0 | shortcut → pin chip |
| Sponsor off, back to the prepared player | 3 → 1 | 2 → 1 | 0 + 0 | 6.8 → 2.7 | 1 → 0 | today → pin chip |
| Halftime: scorebug off, halftime stats on | 3 → 2 | 1 → 2 | 0 + 0 | 5 → 5.3 | 1 → 0 | shortcut → pinned block Out, pin chip |
| Second half: halftime off, scorebug back, the next planned strap selected | 5 → 3 | 3 | 0 + 0 | 10.5 → 8 | 0 | today → pin chip |
| **Total** | 13 → 8 | 7 → 8 | 0 | 27 → 21.4 | 2 → 0 | |

CAPACITY after [{"size":"1366x768","asked":16,"pinned":16,"fold":[{"control":"Take","above":true,"below":0},{"control":"Out","above":true,"below":0},{"control":"Pin strip","above":true,"below":0}]},{"size":"1920x1080","asked":16,"pinned":16,"fold":[{"control":"Take","above":true,"below":0},{"control":"Out","above":true,"below":0},{"control":"Pin strip","above":true,"below":0}]}]
CAPACITY before [{"size":"1366x768","asked":16,"pinned":0,"fold":[{"control":"Take","above":true,"below":0},{"control":"Out","above":true,"below":0}]},{"size":"1920x1080","asked":16,"pinned":0,"fold":[{"control":"Take","above":true,"below":0},{"control":"Out","above":true,"below":0}]}]
