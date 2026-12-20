# Motion under normal show controls

A still can look right while an update replays the entrance or a late callback
puts a graphic back on air. Start with the dashboard. The operator should be
able to run the show without coordinating animation cues.

## Scope and acceptance

- Recommend restrained In, Hold and Out motion in the graphic skill by default.
  Keep the design open, preserve still and reduced-motion choices and give
  reading priority. Generate the distributed copy from the source.
- Use existing Take, Out, field edits and show actions. Keep a deliberate
  reveal under operator control. Add no new dashboard controls.
- Audit seven existing designs in a browser. Keep each document alive through
  Take, settle, a live change, a loop boundary where relevant, Out and another
  Take. Interrupt an entrance and check for delayed content after clearing.
- Record what is visible at reading size and which output paths remain
  unverified. Separate observed behavior from the desired motion. Recommend
  one small recipe and regression test.

This work does not change template playback, ship a new preset, benchmark
model performance or certify a hardware or broadcast setup.

## Template audit

These are capabilities in the source. Use the same live document to check
the behavior in the right column. A family can have other designs.

| Design | Current behavior in source | What to watch |
| --- | --- | --- |
| Hairline (`lt01`) | The line reveals the lower third. The standard field writer replaces the name in place. | Look for a clean edge and a steady name. A sheen confined to the accent would need authoring. |
| Baseline basketball scorebug | The pack's +2 action changes the home score. A changed value scales the entire points slot for 250 ms. | Change 10 to 12 with the clock running. The tens digit should stay still for a digit-only effect. |
| Clean Quiz (`qz04`) | All four choices are public. Continue marks the correct row. Play clears that mark. | Check for a tell before Reveal and on re-entry. A free-response answer needs a separate hidden field. |
| News Strip (`tk01`) | The marquee repeats after half the doubled track width. An edit hands travel to a new tween. | Watch both sides of the join, then edit a story while the track moves. |
| Quiet Sponsor Rotation (`bug24`) | The stage fades to zero, switches slots and fades up. Only one slot shows at a time. | Watch two rotations. A true crossfade needs outgoing and incoming marks visible together during the blend. |
| Lyric Line (`card51`) | The card fades on Take. The standard writer replaces Now and Next directly. | A verse change needs its own transition if the card stays on air. Both lines should settle for singing. |
| Champion Card (`wn01`) | Take introduces the champion. Continue reveals the score and runner-up. | Correct the score before the reveal. Check the result stays hidden on the next Take. |

The standard writer is in `src/model/graphicSourceContract.ts`. See also
`public/packs/baseline-basketball.noacgpack.json` and the runtimes under
`src/templates/` in `quiz/shared.ts`, `tickers/tickerMotion.ts`,
`types/identityBugs.ts` and `competition/reveal/shared.ts`.

## Smallest next change

Start with one dashboard test on the existing basketball scorebug. Take,
start the clock and press +2 once. Assert that the same layer stays live,
the score changes exactly once from 10 to 12 and the clock keeps counting
from the same start time. Send the unchanged value again and require no
second emphasis. Check Out, a fresh Take and Out during entry.

Once that path is reliable, try a short emphasis on the changed digit in
its existing slot. Preserve the actual score as one editable value. Skip
the effect for reduced motion. No extra operator button is needed.

## What each output path can show

| Path | How the graphic runs | What still needs checking |
| --- | --- | --- |
| Studio preview and browser output | Both use `src/preview/composeDocument.ts`. The output stage in `src/output/stage.ts` also handles commands, loading and catch-up. | A document test covers template behavior. Exercise the actual dashboard, reconnect and layer replacement separately. |
| CLI preview and screenshots | Preview holds a live document. Repeated `--event` values can drive a sequence for a screenshot. Each new screenshot invocation starts fresh. | Watch the interval between samples. A final frame cannot show a restart. |
| HTML overlay for OBS or vMix | `htmlOverlay.ts` autoplays baked data on load and supports control messages. | Check for a second entrance on connection and measure timing in the actual player. |
| SPX and CasparCG | `spxStarter.ts` packages relative assets. `casparcg.ts` inlines them and adapts JSON or XML updates. | Exercise the host's data, Continue and stop commands. |
| H2R | `h2r.ts` maps successive play calls to entrance and exit. | Verify the toggle after an interrupted entrance. |
| OGraf and LiveOS | `ograf.ts` maps steps and actions. LiveOS uses that package. | Check the target renderer's steps, updates and cancellation. |
| File render | `src/render/runtimeScript.ts` advances a virtual clock. WebM, ProRes 4444 and PNG sequences support alpha. MP4 flattens the background. | Inspect the encoded join and tail. A PNG still says nothing about either. |

Export target files above are in `src/export/targets/`. These are source
observations. They do not establish timing or compatibility on any host.
