# Round 3: a wireframe start and a show to design for

Spec: `docs/work-specs/agent-polished-default/spec.md`, AC-2. Measured 2026-12-24. The first two
rounds (`ac-2-default-bar.md`) missed because they only added adjectives to `SKILL.md`: the new
graphics came out almost identical to the old ones, so the judge split them.

**Result: the default look changes visibly, and no round got worse at being fit for air. AC-2's own
count (pairs won) was not run:** the pair judge was outside what this round was allowed to use, so
the owner's before-and-after review decides, as AC-2 says it may.

## Why every short prompt looked the same

- 16 short prompts with the skill on main: nearly all a near-black box with an amber edge, the
  scaffold's typeface (Inter) in 9 of 16.
- The scaffold is not the main cause. With a grey wireframe in its place and nothing else changed
  but a line asking whose show it is (S22), about 14 of 16 were still dark: navy and amber.
- Naming that habit alone (S23) moved the look to a second habit: a cream card, a serif and a
  rust-red rule. Asking for three directions without naming either (S24) gave half of each.
- Naming both habits (S25), or naming both and asking for three one-line directions (S26), broke
  both. S26 was the more restrained of the two and was taken.

## What changed

- `src/templates/types/neutralDesign.ts`: the CLI's neutral scaffold is a grey wireframe whose
  comments call its values placeholders. No Studio default uses it.
- `SKILL.md` step 2: settle whose graphic this is, take the look from that show, note three
  directions that are neither habit, build one. The brief and a given brand win over all of it.
- The scaffold's masked lines have a line height of 1.3. At 1.1 the mask cut the tails off "g" and
  "y", or the ring off "Å", in most of the catalog's typefaces; it showed in one S26 graphic, an
  Instagram handle, once agents stopped keeping Inter.

## Numbers

`scripts/short-bench.mjs`, Opus 5.5 at high, singles by the ladder's Opus judge, three readings.
The control for the short set is S14 (the same day, the skill on main); for the long set S28, run
beside S27.

| | short, new (S26) | short, main (S14) | long, new (S27) | long, main (S28) |
|---|---|---|---|---|
| handed in as ready | 12 of 16 | 8 of 16 | 9 of 15 | 10 of 15 |
| fit for air by the singles | 13 of 15 judged | 14 of 16 | 12 of 15 | 10 of 15 |
| usable (handed in and fit) | 10 of 16 | 7 of 16 | 6 of 15 | 6 of 15 |
| median wall | 272 s | 229 s | 321 s | 355 s |

- Not fit in S26: the hockey scorebug (long team names wrap and fill the bar) and the Instagram
  handle (the cut "g" above). The league table ran out of time before its record.
- S29 made those last two again after the line height fix. The handle passed 3 of 3; the league
  table was handed in but not fit: its rows change size after an Update. The league table also
  failed with the skill on main.
- Every graphic not handed in, on both sides, had required pictures left unopened.
- The long briefs, which name their colours and tone, came out as the brief asked on both sides.

## What is left

- About half of the short set now uses royal blue, often with white. It is a television convention
  and the shapes differ, but it is the next habit to watch.
- One run a brief, so a difference of one or two graphics is noise.
- The scaffold's line height changed after S26 and S27, so only S29 ran with it.
- After the rounds, "amber" became "yellow-orange" in the skill's sentence: the skill's text test keeps
  house palette words out of it. The sentence names a look to avoid, not one to use, and no round
  ran on the new word.
