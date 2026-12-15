# AC-2: the default bar, measured (missed on short prompts; the owner's gallery decides)

Spec: `docs/work-specs/agent-polished-default/spec.md`, AC-2, D1 and D3. Measured 2026-12-15 on
branch `claude/q-agent-polished-default`. The bar: the frozen judge prefers the new graphics in at
least 11 of 16 short pairs (a tie is not a win), with no new basic mistakes or missing actions,
and the old skill is preferred in no more than 7 of the 15 long tuning briefs. The owner's
gallery verdict overrides the judge.

**Result: the short set misses the bar; the long set is on the line.** Short prompts: the new
skill won 7 of 16 (needs 11), and lost one graphic it did not hand in. Long briefs: the judge
preferred the old skill in 7 of 15 pairs, exactly the most allowed; with the choir vote, which the
new skill did not hand in and so lost by default, the old skill takes 8. Either way the short-set
bar fails, so the skill change is not landed: it stays in the branch's history, one revert away,
until the owner's gallery verdict.

## What was measured

The new skill (commits `58c66500e` and `b412169ba`, with the skill test change `51d305801`, all
reverted before landing) added:

- **D1, a default bar** in `SKILL.md`: finished at its own sample values and made for this brief;
  restrained (one thing reads first, the picture keeps room); not loud or AI-looking. No colours,
  faces, sizes or timings. The "safe sample or empty" rule asked for a believable sample for what
  the graphic exists to show.
- **D3, one look on a first build**: open `references/critique.md`, run its steps 1 to 3 on the
  frames already rendered, at most three changes, named in one line. Not on a fix, an imported SVG
  drawing, or when another design skill owns the look. The full critique stays opt-in.

A smoke cell first showed the agent looking at its frames without opening the critique, so the
step was made explicit ("open ... and run its steps 1 to 3") before the measured run; the smoke
cell was discarded from the pairs (it stays in the ledger as stage `polished`, S2).

## How it ran

- Builds: `scripts/short-bench.mjs`, Opus 5.5 at high on the subscription, this checkout's CLI and
  skill against https://noacg.studio, as in AC-1. $0 credit.
  - Short set: stage `polished` paired against the AC-1 baseline cells (main `b6c4b71`, ledger
    phase S1), copied into the same run directory. Between that commit and `6560da8` the capture
    code did not change and the CLI stayed at 0.13.0, so both sides were captured by the same
    rule; other CLI commands and the skill's rundown text (folders and pins in a production) did
    change, which no short brief uses.
  - Long set (the 15 library tuning briefs): stage `control` ran first, on the unchanged skill at
    main `6560da8`, before any skill file changed, so its sessions read the old skill through both
    the plugin and `noacg docs`. Then stage `polished` on the new skill.
- Judges: pairs by the exam's frozen judge (`benchmarks/harness/judge`, Fable 5.1, fingerprint
  `60bfb08e18a4`), both orders, delivered graphics only (`--judge --pairs`); short-set singles by
  the ladder's Opus judge, three readings, as AC-1. A stage with no delivered graphic loses its
  brief by default (`--compare`). Long-set basic mistakes are read from the pairs' airable flags,
  the validator and the operator buttons; the pair judge gives no typed mistakes and no singles
  were run there.
- Records: `benchmarks/harness/short/S2/short/` and `.../S2/tuning/` (summaries, cells, readings,
  `compare.json`, tallies); the new sessions in `benchmarks/harness/ledger.json` under S2, the
  baseline's under S1.

## Short prompts (16)

| | new skill | today's skill |
|---|---|---|
| pairs preferred by the judge (both orders) | 7 | 6 |
| lost by default (not handed in) | 1 | |
| ties | 2 | |
| delivered | 15 of 16 | 16 of 16 |
| usable by the singles (2 of 3 readings) | 13 of 16 | 12 of 16 |
| a pair reading called it not airable | guest quote, league table | breaking strap, poll, sponsor strip, episode title |
| notional build cost | $25.18 | $24.10 |
| median wall | 214 s | 177 s |

- New wins: breaking strap, episode title, sponsor strip, starting soon, quick poll, hockey
  scorebug, news ticker. The first four are the graphics the baseline left unfinished at its own
  sample values (a lone tag, a missing title, placeholder logos); the new bar fixed every one.
- Old wins: guest quote, Instagram bug, league table, Finnish name strap, Swedish countdown, up
  next, and the darts score by default (its new session said NOT READY). In most of these the two
  designs were near identical and the judge decided on a detail or on how long values wrapped.
- New basic mistake: one, the darts score not handed in (`empty-or-broken` in all three readings).
- Two ties came from the judge preferring position A in both orders (winner lower third, timer).

## Long tuning briefs (15)

| | new skill | today's skill |
|---|---|---|
| pairs preferred by the judge | 2 | 7 |
| lost by default (not handed in) | 1 | |
| ties | 4 | |
| undecided (both failed to deliver) | live vote | |
| delivered | 13 of 15 | 14 of 15 |
| a pair reading called it not airable | youth summit bug, futsal card | basketball scorebug, darts duel |
| notional build cost | $25.84 | $26.25 |
| median wall | 279 s | 283 s |

The judge's reasons for the old wins point one way: the new graphics were smaller or quieter where
the brief asked for presence. The lecture countdown lost the large digits "readable from the back
of a lecture hall", the Christmas hold and the brass-band strip lost their festive character, and
the race clock and the summit bug were judged less direct. "Restrained" in the bar overrode briefs
that spell out their own tone. The new skill also failed one brief the old one delivered (the
choir vote: the session stopped after 4 minutes, saying it ran out of time).

## What I see in the frames

Short set, by eye: the new skill fixed the unfinished graphics, and the rest look much like the
baseline. Nearly every graphic is still a small charcoal plate with one warm accent. The bar named
"made for this brief" but did not change the default look. Long set: the new graphics are calmer,
and on briefs that ask for size or festivity, worse.

## For the owner

The gallery is a private page with every pair, blind, A or B in a random order, each with its own
sample frame and its long-value frame. Picks are saved and can be read back.

Three ways on, for the owner to choose:

1. **Keep D3 and the sample-value rule, rework D1.** The finished-at-sample-values fix won all four
   of its pairs; "restrained" cost the long set. A second round would drop "restrained" as a
   default, keep "the brief's own words set the tone and size", and measure again.
2. **Land as it is**, on the gallery verdict overriding the judge.
3. **Stop here**: the default look stays as it is today, and AC-3 onwards waits.

## Spend

$0 credit. Notional, on the subscription: builds 15 control sessions $26.25 and 32 new-skill
sessions $52.11 (the smoke cell $1.09 included); judge 28 pairs $373.68 (Fable 5.1, both orders)
and 48 new short singles $58.74.

# Round 2 (2026-12-15): the brief sets the scale. Missed again; the default look stays as it is

The decision on #3433 after round 1 (the wave coordinator, under the owner's standing decisions,
with the owner's gallery free to override it): keep the first-build look and the sample-value rule,
drop "restrained" as a default, measure once more with the same judge and sets, and if AC-2 still
misses, leave the default look as it is and stop.

## What changed

- "Restrained" became **"Scaled and toned by the brief"**: size, weight and character follow what
  the brief asks (a corner bug stays small, a full-frame slate fills its frame, a celebration may
  celebrate). Where the brief says nothing, choose what that kind of show would air.
- The first-build look is named as one pass inside the time the session has, never a reason not
  to hand in. In round 1, two long-brief sessions ended their own turn after about four of their
  twenty minutes, saying time was up.
- Pairs were made against the same graphics as round 1: the S1 baseline cells for the short set,
  and the S2 control cells for the long set, copied into the S3 run directories. Records:
  `benchmarks/harness/short/S3/`; sessions under S3 in the ledger.

## Result

| | short (16) | long (15) |
|---|---|---|
| preferred by the judge: new / old | 7 / 4 | 2 / 3 (judging stopped at 7 of 11 pairs) |
| ties | 4 | 2 |
| lost by default (new not handed in) | 1 (league table) | 3 (choir vote, futsal card, race clock) |
| bar | new wins at least 11: **misses (7)** | not finished: the short miss already decides |
| delivered, new / old | 15 / 16 | 11 / 14 |
| usable by the singles, new / old | 15 / 12 | not run |
| new basic mistakes (singles) | none | |
| notional build cost, new / old | $26.38 / $24.10 | $26.41 / $26.25 |
| median wall, new / old | 199 s / 177 s | 299 s / 283 s |

- Short-set wins for the new skill: breaking strap, hockey scorebug, starting soon, quick poll,
  sponsor strip, news ticker, episode title. Old: guest quote, darts score, Finnish name strap,
  Swedish countdown, and the league table by default. Ties: winner lower third, corner timer,
  Instagram bug, up next.
- The new skill's graphics were better by the singles (15 of 16 usable against 12, no new basic
  mistake), but the pair judge still split the rest of the near-identical designs both ways.
- On long briefs the new skill handed in 11 of 15 against 14: three more sessions ended early
  with a NOT READY or no record, the same early stop as in round 1, despite the added line.
- The long-set pair judging was stopped after 7 of its 11 pairs, when the judge model's usage
  limit paused it with no reset time, since the short-set miss already decides the round.

## Outcome

AC-2 is not met after the two rounds the decision allowed. The skill on main stays as it is: no
default bar and no first-build look. Both rounds stay in the branch history (round 1:
`58c66500e`, `b412169ba`, `51d305801`; round 2: `552ad5065`) for a later reapply. The owner can still
override this from the gallery.

Two findings outlast the miss and are worth a later spec of their own:

- The sample-value rule alone fixed every graphic the baseline left unfinished, in both rounds.
  It is the one change that won every pair it touched.
- The first-build look made sessions stop early on long briefs: not handed in, 1 of 15 for the
  old skill, 2 for round 1's new skill and 4 for round 2's (live vote failed in all three). A look
  pass that costs a hand-in costs more than it gains.

Round 2 spend: $0 credit. Notional: 31 builds $52.78; 22 pairs $280.12 (15 short, 7
long, each in both orders); 45 new short singles $56.27.
