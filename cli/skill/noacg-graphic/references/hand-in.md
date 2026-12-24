# Handing in a record instead of saving

Only when the host you work for saves the graphic itself and asks you to hand in a record (a
container, a bench). The host names the folders; this file says how. Never run `noacg save` or
`noacg login` there.

1. Make the graphic with the loop (steps 1 to 4 of the skill) until `noacg validate` reports no
   errors and you would air it.
2. `noacg coverage <graphic> --out <coverage folder>` writes the frames to look at, `coverage.json` (what each frame shows) and `review.json` (every frame, each with an empty
   verdict). A picture that is exactly the same in several states is listed once, and `standsFor`
   names them all: open it once and judge it as each of them. A `-strip` frame is one timeline (the Take, an action, Next, the update, Out, a
   second Take): its moments left to right and down, the time under each; the state an action, a
   step, the update or the second Take ends in is also a full frame of its own. Settled means the
   step's own timeline has ended. The long and empty values are also shot at the last step, and
   Out and the second Take start from there. Actions are pressed from the settled Take only: when
   one matters after a reveal, shoot it there with `screenshot --event`. When it ends with a `Finding:` (an
   action the machine ignores, one that shows no change on screen, or a picture that covers a text
   or pushes it out of the frame once an image field is filled), fix the sources and run it
   again before you review: a viewer sees nothing when the operator presses that button.
3. Start with any `view-` frames at 640 × 360. Before zooming or checking the data, write down
   the leader and points, then the last two teams with positions and points, where applicable.
   Create `viewing.txt` beside `review.json` for these observations. Note which column took
   effort to follow, what needed enlarging and the evidence for any limitation you accept.
   Compare your answers with `coverage.json`. Check the realistic `editorial` values separately
   from the repeated words in `long`. A fit that loses the figures still needs work.
   For fixed standings columns use a hidden field. For live columns put a second supported set
   of labels in `f3` in the JSON file given to `--stress`. Report the range you actually checked.

   Open every frame `review.json` lists, one at a time, and only then set its verdict: `ok` when
   you would air that frame as it is, every moment of a strip included. Write the verdicts of the
   frames you have seen before you fix anything: only a frame you closed can keep its verdict in the
   next coverage. When one shows something you would not air, fix the sources, validate, and run coverage again into the same folder: that writes a new
   `review.json` for the new version. A frame that looks exactly as when you closed it keeps its
   verdict, marked `carried`; every other frame is empty again, and you open each of those before
   you set it. On it, `fixed: <what>` is the verdict for a frame that now shows the fix. Any other
   verdict leaves the frame open.
4. `noacg record <graphic> --out <record.json> --review <coverage folder>/review.json`. It refuses
   while a frame has no verdict or an open one, or when the graphic changed after its coverage,
   and says which. Nothing is handed in until it passes; the last record is what the host takes.
5. End with one line: `DELIVERED`, or `NOT READY: <why>`. A passing record is not ready by itself:
   "Ready is binding" in the skill decides.
