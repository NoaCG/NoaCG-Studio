# AC-2: Position, checked on real scaffolds

2026-12-15, cloud session, this branch's CLI (0.13.0 plus this change) against this checkout's
own dev server (`npm run dev:worktree`, port 5174).

## Every anchor kind on a real scaffold

`noacg scaffold` was run for each zone below and `readPlacement` read the result. What the Tune
tab offers is the pair in the last column.

| Scaffold | Root | Pair |
| --- | --- | --- |
| `--type lower-third --zone bottom-left` | `.lower-third` | `left` 120 from the edge, `bottom` 119 from the edge |
| `--type lower-third --zone top-right` | `.lower-third` | `right` 120 from the edge, `top` 86 from the edge |
| `--type lower-third --zone mid-center` | `.lower-third` | `left` 0 off the centre, `top` 0 off the middle |
| `--type lower-third --zone bottom-center` | `.lower-third` | `left` 0 off the centre, `bottom` 119 from the edge |
| `--fields "Name:text=Anna" --zone top-right` | `.graphic` | `right` 120, `top` 86 |
| `--type scoreboard` (catalog and `--design neutral`) | `.scoreboard` | `left` 0 off the centre, `top` 86 |
| `--type ticker` | `.ticker` | `left` 0 off the centre, `bottom` 119 |
| `--type transition` (full frame) | `.transition` | none |
| `--type holding-screen`, `--type sign-off` (full-frame root, placed child) | `.starting-soon` | none |

## Moved in the preview, then played outside it

The top-right and the mid-center scaffolds were moved through the running preview's own write
route (`POST /tune { axis, value }`): x to 300, y to 200. Each write changed only that number
(`right: 300px;`, `top: 200px;`; `left: calc(50% + 300px);`, `top: calc(50% + 200px);`). Each
package was then opened on its own from disk at 1920x1080, the way a browser source plays it,
and played. Its root's box:

- top-right: 300 px from the right edge, 200 px from the top, as the sliders said.
- mid-center: box centre at (1260, 740), which is the frame's centre plus (300, 200).

`noacg validate` passed on both (0 errors; the one warning is the scaffold's own
`backdrop-filter` note).

## Not observed here

The studio open and a production's play of the saved graphic need `noacg save` into a signed-in
library, which this session cannot do. Neither the studio nor a production reads the anchor
from the CSS (a production places a cue from the graphic's measured box,
`src/control/cueAdjust.ts` `zoneOf`), so both play the moved number as written. The observed
open is left for the owner's walk with AC-5 (`evidence/ac-5-walk.md`), which saves a graphic
moved this way.
