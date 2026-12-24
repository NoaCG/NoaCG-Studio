# AC-4: the bench rounds of four further recipes (passed, accepted by the owner)

Spec: `docs/work-specs/agent-graphic-recipes/spec.md`, AC-4. Issue #3434. Measured 2026-12-23 and
2026-12-24 with `scripts/short-bench.mjs --set recipe-<id>`, Opus 5.5 at high effort on the
subscription, one fresh session per brief, five briefs per kind.

**The owner accepted all four on 2026-12-24**, from the figures and pictures of these rounds.

| recipe | whole checklist, without | whole checklist, with | fit for air, without | fit for air, with |
|---|---|---|---|---|
| scoreboard | 1 of 5 | 5 of 5 (two read by eye) | 5 of 5 | 4 of 5 |
| poll | 0 of 5 | 4 of 5 | 2 of 5 | 5 of 5 after one correction (4 of 5 before) |
| winner | 0 of 5 | 5 of 5 | 3 of 5 | 4 of 5 |
| question-qr | 0 of 5 | 5 of 5 | 5 of 5 | 5 of 5 after one correction (4 of 5 before) |

"Fit for air" is the majority of three readings of the same pictures by the bench's fixed judge.
The bar is the whole checklist on 4 of every 5 briefs, and a baseline that is beaten.

## What stands behind the numbers

- **The winner checklist was corrected after its run**: it did not know "What was won", which is the
  recipe's own name for that input, and first counted 3 of 5. The baseline is 0 of 5 either way,
  because no graphic could hide the name again.
- **poll**: the fifth brief ("poll results") was built as finished figures, which the recipe
  allows, so it has no voting to close.
- **scoreboard**: football and floorball ended without a hand-in record, so the checklist tool
  counts them as failed. Their files are complete and their inputs and buttons were read by eye.
- **The one scoreboard that is not fit for air** showed -1 when -1 was pressed at 0. The recipe
  then said to paint that as 0. That is worse: the stored score stays at -1, so the next goal only
  brings it back to 0. The recipe now says to paint the score as it is and to test the sequence.
  This change has not been through a round. A lower limit for such a button is a product change.
- **The two corrections**: "Voting closed" takes the place of "Vote now", and the QR card closes up
  around "Questions closed". Both had left an empty space. Each was run again on its five briefs.
- **The question-qr checklist was corrected after its first run**: it asked for the code as a
  picture, and the join card draws the code from its link. Both arms were counted again with it.
- **The judge's pictures were taken again** for every arm, because the long test text used to stop
  in the middle of a sentence and looked like a cut (fixed in #4067). Earlier totals are not
  comparable.
- **Cost**: a session with a recipe took longer on average: 306 s against 258 s (poll), 400 s
  against 249 s (winner), 391 s against 155 s (question-qr), and 494 s against 393 s (scoreboard).
- **Look**: with the recipe, the raffle winner became a full-screen graphic instead of a strap.

One run of five per arm is a small sample: a difference of one graphic is within chance. The
difference in the checklists is not.
