# AC-3: the timer recipe's bench round (bench half passed; the owner's verdict is open)

Spec: `docs/work-specs/agent-graphic-recipes/spec.md`, AC-3 and D6. Measured 2026-12-15 on branch
`claude/as-agent-recipes`. Issue #3434.

**Result: the recipe beats its baseline.** With the recipe, 5 of 5 short timer briefs produced a
graphic that shows, in `noacg inspect`, an input for a target clock time and Start, Pause and Reset
buttons. Without it, 0 of 5 did. The bar is 4 of every 5. The timer recipe shipped in PR #3696
(AC-1) on this result. AC-3 stays open until the owner's verdict on the frames and buttons below.

## What was measured

- **Briefs**: `benchmarks/agent/recipes/timer/briefs.json`, five prompts typed the way they arrive
  during a show: "timer for the break", "countdown for the panel, 10 minutes", "speaker timer,
  3 min each", "pre-show countdown", "Q&A timer, 15 min". None names an end time, a clock time or
  a reset.
- **Checklist** (`benchmarks/agent/recipes/checklist.mjs`, written before the recipe arm ran and
  not changed since): an input whose label names a target or end time and is not a number; a
  button for start, for pause and for reset, matched on the button's label or event.
- **Arms**: `timer-baseline` ran first, on main `00bdce62` with today's skill and CLI, before any
  recipe file existed. `timer-recipe` then ran on the AC-1 branch's skill and CLI (the recipe, the
  six-line index in SKILL.md and `noacg docs recipe`). The two arms differ in the skill and in
  `noacg docs` gaining `recipe`.
- **How it ran**: `scripts/short-bench.mjs --set recipe-timer`, Opus 5.5 at high effort on the
  subscription through the cloud session's proxy, against https://noacg.studio, the forced look
  required, three lanes. $0 credit. No judge was run.

## Per brief

| brief | without the recipe | with the recipe |
|---|---|---|
| timer-break | pause only (no target time, start or reset) | all four |
| timer-panel-10 | pause only | all four |
| timer-preshow | pause only | all four |
| timer-qa | pause only | all four |
| timer-speaker | reset only (a two-speaker debate clock) | all four |

Four of the baseline graphics were the countdown type with Pause, Resume and ±1 min, starting at
the Take; the speaker brief became a two-speaker debate clock (Switch speaker, Penalty, Reset
clocks).
Every recipe graphic has Label, Length (minutes) and Ends at (HH:MM, empty by default), and Start,
Pause, Resume, Reset, +1 min and −1 min. All ten were delivered, validator clean.

## What else the transcripts show

- **The right recipe, read once.** Each recipe session ran `noacg docs recipe timer` exactly once.
  No baseline session asked for a recipe (none existed). This is a first reading for AC-5, not its
  check: AC-5 also needs briefs of other kinds.
- **The extra is named.** All five recipe sessions' reports name Ends at, as D5 asks.
- **Ends at works.** On two of the graphics, a screenshot two seconds after Start with Ends at set
  seven minutes ahead read 6:37 and 6:27. With it empty, they counted their length (9:59 for the
  10-minute panel).
- **It costs more.** Recipe sessions took 337 to 622 s (baseline 130 to 359 s), at $1.32 to $2.73
  notional each (baseline $1.12 to $1.51). They build more: a third state, two more buttons and a
  time field.
- **Two looks were not finished.** timer-qa opened 0 of its 31 frames before handing in, and
  timer-speaker opened 16 of 31, reusing an earlier run's review. Both were still counted as
  delivered. This is the forced look's own rule, not this recipe's, and it does not change the
  checklist.
- **Recovery after a reload** is described differently from report to report: with Ends at set,
  the count resumes; from the length alone, most restart from the full length. The recipe asks for
  a resume from the saved start time. A person should press it once before relying on it.
- Two reports note that the design's CSS needs a newer Chromium than CasparCG 2.3.x. That is the
  look (#3433's area), not the recipe's.

## Records

- `benchmarks/agent/rounds/2026-12-15-timer-recipe/`: each cell's `cell.json`, both stages'
  settings (`summary.json`) and the checklist for all ten cells (`checklist.json`).
- `benchmarks/harness/ledger.json`: the ten sessions under phase S4. They ran as S3, but #3433's
  round 3 landed its own S3 first, so they were renumbered.
- The frames and buttons for the owner are on a private review page (link on #3434). Screenshots
  are not committed.

## The owner's verdict

Open. The owner judges the five pairs of frames and buttons and answers on #3434. Until then,
AC-3 is not accepted.
