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

The initial audit left playback unchanged. The follow-up below uses the
existing templates and controls. It adds no preset, model benchmark or
certification of a hardware or broadcast setup.

## Follow-up acceptance

1. Keep the scoring buttons still when names change. Show long, similar team
   names beside their actions at laptop and narrow widths. Retain the full
   accessible name on each button, the arranged order and each press target.
2. In the Baseline scorebug, respond to a button or field update by briefly
   emphasizing only digits that changed. Keep the score editable as one
   value. Preserve the running clock, duplicate updates and Take and Out.
3. Blend two filled sponsor slots through their handover. Skip empty slots.
   Transition the Lyric Line text on a verse change and keep the hold still.
   Avoid stale content through interruption and another Take.

Respect reduced motion. Check each change in a browser before landing it.

## Template audit

One design per family ran in local Chromium 149 at 1920 by 1080 with a
controlled clock. Each used the Studio document composer and the template's
own commands. After a normal exit and a second Take and Out, a third Take
was interrupted at 128 ms. All 35 clear samples had zero visible pixels,
including the late samples after interruption. The check recorded 149 images
and 7,937 animation frame observations. Sampling cannot rule out every flash.

| Design | Observed behavior | Assessment at 640 by 360 |
| --- | --- | --- |
| Hairline (`lt01`) | The line entered first. Editing the name kept the lower third on air. | Clear name, small role text. No accent sheen. |
| Baseline basketball scorebug | +2 changed 10 to 12 with the clock running. The unchanged update kept 12. | The score stayed legible. No digit pulse was visible. |
| Clean Quiz (`qz04`) | All four choices stayed neutral until Continue. The next Take removed the correct mark. | The answer key stayed concealed. A free-response question still needs a hidden answer. |
| News Strip (`tk01`) | The track moved 2.24 pixels per 16 ms across its 1,875 pixel join and kept moving through an edit. | No jump at this join. Check reading time again with the actual stories. |
| Quiet Sponsor Rotation (`bug24`) | Two sample marks used the same slot. The stage faded through a gap. | Small marks and a tiny heading. A true crossfade needs both marks visible during the blend. |
| Lyric Line (`card51`) | The card faded in. Editing Now and Next replaced both lines immediately. | A steady, readable hold. No verse transition. |
| Champion Card (`wn01`) | Continue revealed the corrected 64 to 58 result. The next Take hid it again. | Strong winner and score. The secondary text was small and the score caption appeared before the result. |

The standard writer is in `src/model/graphicSourceContract.ts`. See also
`public/packs/baseline-basketball.noacgpack.json` and the runtimes under
`src/templates/` in `quiz/shared.ts`, `tickers/tickerMotion.ts`,
`types/identityBugs.ts` and `competition/reveal/shared.ts`.

## Dashboard check and smallest next change

The offline dashboard check in `e2e/baseline-basketball.spec.ts` counted
one entrance through +2 and Update. The clock kept counting from its
original start. Out cleared the graphic and the next Take restored 12.

The pack's `update()` contains a 250 ms scale effect on the entire score
slot. The button's event payload can write the value directly through
`noacgApplyPayload`. In the dashboard observation, neither +2 nor the
unchanged Update scaled the slot.

Try a short emphasis on only the changed digit when the displayed value
changes through either path. Keep one editable score and no extra button.
Test 10 to 12 with the clock running. Require one emphasis on the 2, none
on the 1 and none on an unchanged update or with reduced motion.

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
