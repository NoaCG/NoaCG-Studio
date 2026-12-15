# AC-1: the short-prompt baseline

Spec: `docs/work-specs/agent-polished-default/spec.md`, AC-1 and D2. Measured 2026-12-15 on branch
`claude/q-agent-polished-default`, whose skill (`cli/skill/noacg-graphic`, published as
`cli/plugin`) is main `b6c4b71`'s, unchanged. Nothing in the skill changed before this run.

## The set

`benchmarks/harness/short/briefs.json`: 16 one-line, typeless prompts of 12 to 43 characters
(the tuning and sealed exam briefs are 221 characters and up), across lower thirds, a corner timer,
a breaking strap, a scorebug, a holding screen, a poll, a sponsor strip, a quote, a ticker, a title,
a social bug, a league table, a duel score and an up-next card, with one prompt in Finnish and one
in Swedish. Their shape is checked by `scripts/short-bench.test.mjs`.

No brief carries stress values. The first smoke cell keyed its values by label words (`name`,
`title`), and the package the agent wrote labelled its fields Kicker, Winner and Award, so the
values landed nowhere. Each graphic is therefore judged with its author's own sample values, as a
user first sees it, beside the long and empty values coverage adds itself.

## How it ran

- `node scripts/short-bench.mjs --run S1 --stage baseline --model claude-opus-5-5 --effort high --lanes 2`:
  one `claude -p` session per brief with this checkout's CLI and skill, the ladder's prompt, 20
  minutes, the forced look required, against https://noacg.studio (deployed at `b6c4b71`).
  Opus 5.5 at high is the Create with AI agent's model and effort (`agents/noacg-harness/agent.md`).
- Funding: the subscription, $0 credit. This cloud session has no owner OAuth token to pass. Its
  children reached the subscription through the session's own proxy, and `claude auth status` in
  their environment read `oauth_token` before each start. Which account the proxy bills was not
  observed directly: it is the session owner's login.
- Two cells (`short-up-next`, `short-sv-new-year-countdown`) were paused by the subscription's
  usage limit at 02:43 UTC. They ran again into the same run directory after the 05:00 reset,
  as the ledger's `paused` entries record.
- Judge: `node scripts/short-bench.mjs --judge`, the ladder's frozen Opus 5.5 judge
  (`benchmarks/harness/ladder/judge.lock.json`, fingerprint `9fa9d7e3ac9b`), singles only, three
  readings a graphic (harness-ladder D8 as amended). The exam's Fable judge is kept for AC-2's
  pairs, as D2 names it. Tally: `--tally`, counted as a ladder rung (`tallyRung`, no screen or match).
- Kept: `benchmarks/harness/short/S1/baseline/` (summary, every cell's `cell.json`, the 48 readings,
  the tally), as `benchmarks/harness/ladder/L2/` keeps its rounds. The packages and frames are not
  committed (about 0.7 MB a package).

## Result

| figure | baseline |
|---|---|
| delivered | 16 of 16 |
| usable (airable by at least 2 of 3 readings, no basic mistake, validator clean, no missing action) | 12 of 16 |
| validator errors | 0 |
| missing actions | 0 (no brief asks for one) |
| judge agreement | unanimous on 15 of 16 |
| notional cost, builds | $24.10, $2.01 per usable graphic |
| median wall | 177 s |
| every reviewed frame opened | 14 of 16 sessions (317 of 323 frames) |
| notional cost, judge | $61.18 for 48 readings |

The four not usable, in the judge's words:

- `short-breaking-strap`: with its own sample values only the red BREAKING NEWS tag is on air; no
  headline appears (3 of 3 readings). The session's own review set every frame `ok`.
- `short-sponsor-strip`: the three sponsor slots show placeholder bars, no name or logo (3 of 3).
  The review also set every frame `ok`.
- `short-quick-poll`: with coverage's long values the question is cut mid-sentence without an
  ellipsis and an option label repeats and breaks (3 of 3).
- `short-league-table`: with coverage's long values the narrow `P` column header stacks into six
  lines and pushes the header band up (2 of 3).

## One frame per graphic, in words

From each graphic's settled frame with its own sample values over the video ground
(`frames/sample-video.jpg`), looked at by the row's author.

| brief | the frame |
|---|---|
| winner lower third | Bottom left: a small gold WINNER tag above a black plate with "Maya Okafor" in bold white and "Best Short Film" under it, a thin gold rule on the left. |
| corner timer | Top right: a black slanted plate with an orange left edge, "TIME LEFT" in small caps over a large white 4:59. |
| breaking strap | Bottom left: a lone red BREAKING NEWS tag; no headline (the judge's failure). |
| hockey scorebug | Top left: a slim strip, HOME 0, AWAY 0, then a pale blue cell with 1ST and 20:00. |
| starting soon | Full frame, near-black with a faint orange diagonal light; a centred dark panel with STARTING SOON spaced in orange over a boxed 4:54. |
| quick poll | Upper left of centre: a dark violet-tinted panel, the question, three options with violet bars and numbers (78, 54, 36). |
| sponsor strip | Bottom right: a thin dark strip with THANKS TO OUR SPONSORS in spaced orange caps and three groups of placeholder bars. |
| guest quote | Lower left: a wide dark panel with a gold rule and quote mark, three lines of serif quote, a gold name and a small role under a short rule. |
| news ticker | Bottom: a full-width dark bar with a yellow NEWS tag on the left, one headline and a clock (02:29) on the right. |
| episode title | Centre right: a dark plate with a gold top rule and "EPISODE 4" in spaced gold caps between two short rules; no episode name in the sample. |
| instagram handle | Top right: a small dark pill with the Instagram glyph, INSTAGRAM in tiny caps over @noacg. |
| league table | Upper left: a black panel, LEAGUE TABLE TOP 5 in condensed caps, a yellow-green rule, five rows of club names in condensed caps with P W D L GD PTS. |
| darts score | Lower left: a BEST OF 7 LEGS tag over two rows, ALEX and SAM in condensed caps, dots for legs and white boxes with 0. |
| Finnish name strap | Bottom left: a white plate with a red left edge, "Aino Virtanen" in bold black, and "Tutkija, Helsingin yliopisto" on a dark line under it. |
| Swedish countdown | Centre: a navy rounded panel with a thin gold border and a star, NEDRÄKNING TILL NYÅR in spaced gold caps over a boxed 0:59. |
| up next | Bottom left: a dark plate with an orange left edge, UP NEXT in small orange caps, "Evening Headlines" in bold white, an orange 21:00 chip and "Live from the studio". |

Read across the sixteen: today's default is competent but uniform. Nearly every graphic is a small
dark charcoal plate with one warm accent (orange, gold or yellow) and small spaced caps. Three are
unfinished at their own sample values (the breaking strap, the episode title's missing name, the
sponsor placeholders), and in two of those the session's own review called every frame `ok`. That
is the gap D1 and D3 (a stated bar, one look-and-fix pass) are meant to close in AC-2.

## Spend

$0 credit. Notional, on the subscription: the S1 smoke cell $1.01 and its 3 readings, the 16
baseline cells $24.10 (`benchmarks/harness/ledger.json`, phase S1), and 48 readings $61.18. An
earlier baseline start with label-keyed stress was stopped before any cell finished and recorded
nothing.
