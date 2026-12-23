Revision deceb24bea4bb042adf02d495625afd5d3bf9925, 2026-12-23, Chromium 159.0.8154.112, offline production page, `e2e/walkthroughs/control-walkthroughs.ts`.

Columns: presses (keys + clicks), pointer moves (travel in px), wheel scrolls (+ modelled in a drop-down), decisions, estimated seconds for a person, scripted wall-clock milliseconds, the way the page offered, slips.

### Election night (60 cues, 120 candidates)

**1366x768, second operator**

| Task | Presses | Moves (px) | Scrolls | Decisions | Est. s | Wall ms | Way | Slips |
|---|---|---|---|---|---|---|---|---|
| Run six candidates in order | 12 (0 + 12) | 12 (4913) | 0 | 1 | 17 | 4469 | today | none |
| Unexpected request: a planned candidate far down (cue 52, Aino Example, Vaasa) | 19 (17 + 2) | 2 (950) | 0 | 1 | 9.5 | 1244 | find | the selection left the planned cue Leo Virta, Uusimaa |
| Return to the planned candidate | 11 (10 + 1) | 1 (344) | 0 | 1 | 5.9 | 925 | find | none |
| Unexpected request: a candidate in no cue (Emma Salo, district 05) | 13 (9 + 4) | 2 (918) | 0 + 13 | 2 | 12 | 1078 | find | the selection left the planned cue Leo Virta, Uusimaa |
| Return to the planned candidate, as planned | 11 (10 + 1) | 1 (344) | 0 | 1 | 5.9 | 830 | find | none |
| Take the count bug off, keep the planned candidate selected | 1 (0 + 1) | 1 (1056) | 0 | 1 | 3.1 | 175 | pin chip | none |
| **Total** | 67 | 19 | 13 | | 53.4 | | | 2 |

Above the fold with nothing scrolled: 7 of 7 essential controls. Rundown rows in view: 14 of 61. One-press moments outside the order: 3.

**1366x768, set it up**

| Task | Presses | Moves (px) | Scrolls | Decisions | Est. s | Wall ms | Way | Slips |
|---|---|---|---|---|---|---|---|---|
| Run six candidates in order | 12 (11 + 1) | 1 (518) | 0 | 1 | 6.1 | 2480 | today | none |
| Unexpected request: a planned candidate far down (cue 52, Aino Example, Vaasa) | 19 (19 + 0) | 0 (0) | 0 | 1 | 6.7 | 1066 | find | the selection left the planned cue Leo Virta, Uusimaa |
| Return to the planned candidate | 11 (11 + 0) | 0 (0) | 0 | 1 | 4.4 | 1216 | find | none |
| Unexpected request: a candidate in no cue (Emma Salo, district 05) | 14 (11 + 3) | 1 (349) | 0 + 13 | 3 | 12.6 | 1600 | find | the selection left the planned cue Leo Virta, Uusimaa; Space took nothing: focus was still in the candidate menu |
| Return to the planned candidate, as planned | 11 (11 + 0) | 0 (0) | 0 | 1 | 4.8 | 458 | find | none |
| Take the count bug off, keep the planned candidate selected | 1 (0 + 1) | 1 (726) | 0 | 1 | 3.1 | 454 | pin chip | none |
| **Total** | 68 | 3 | 13 | | 37.7 | | | 3 |

Above the fold with nothing scrolled: 7 of 7 essential controls. Rundown rows in view: 14 of 61. One-press moments outside the order: 3.

**1920x1080, second operator**

| Task | Presses | Moves (px) | Scrolls | Decisions | Est. s | Wall ms | Way | Slips |
|---|---|---|---|---|---|---|---|---|
| Run six candidates in order | 12 (0 + 12) | 12 (5259) | 0 | 1 | 17 | 5068 | today | none |
| Unexpected request: a planned candidate far down (cue 52, Aino Example, Vaasa) | 19 (17 + 2) | 2 (1265) | 0 | 1 | 9.5 | 1620 | find | the selection left the planned cue Leo Virta, Uusimaa |
| Return to the planned candidate | 11 (10 + 1) | 1 (368) | 0 | 1 | 5.9 | 1170 | find | none |
| Unexpected request: a candidate in no cue (Emma Salo, district 05) | 13 (9 + 4) | 2 (1873) | 0 + 13 | 2 | 12 | 1701 | find | the selection left the planned cue Leo Virta, Uusimaa |
| Return to the planned candidate, as planned | 11 (10 + 1) | 1 (368) | 0 | 1 | 5.9 | 802 | find | none |
| Take the count bug off, keep the planned candidate selected | 1 (0 + 1) | 1 (1598) | 0 | 1 | 3.1 | 184 | pin chip | none |
| **Total** | 67 | 19 | 13 | | 53.4 | | | 2 |

Above the fold with nothing scrolled: 7 of 7 essential controls. Rundown rows in view: 22 of 61. One-press moments outside the order: 3.

**1920x1080, set it up**

| Task | Presses | Moves (px) | Scrolls | Decisions | Est. s | Wall ms | Way | Slips |
|---|---|---|---|---|---|---|---|---|
| Run six candidates in order | 12 (11 + 1) | 1 (803) | 0 | 1 | 6.1 | 2313 | today | none |
| Unexpected request: a planned candidate far down (cue 52, Aino Example, Vaasa) | 19 (19 + 0) | 0 (0) | 0 | 1 | 6.7 | 1123 | find | the selection left the planned cue Leo Virta, Uusimaa |
| Return to the planned candidate | 11 (11 + 0) | 0 (0) | 0 | 1 | 4.4 | 1015 | find | none |
| Unexpected request: a candidate in no cue (Emma Salo, district 05) | 14 (11 + 3) | 2 (1004) | 0 + 13 | 3 | 13.7 | 1739 | find | the selection left the planned cue Leo Virta, Uusimaa; Space took nothing: focus was still in the candidate menu |
| Return to the planned candidate, as planned | 11 (11 + 0) | 0 (0) | 0 | 1 | 4.8 | 428 | find | none |
| Take the count bug off, keep the planned candidate selected | 1 (0 + 1) | 1 (1237) | 0 | 1 | 3.1 | 764 | pin chip | none |
| **Total** | 68 | 4 | 13 | | 38.8 | | | 3 |

Above the fold with nothing scrolled: 7 of 7 essential controls. Rundown rows in view: 22 of 61. One-press moments outside the order: 3.

