# The basics from a design review of the bench graphics

Issue #3433. A text change to the skill only: `cli/skill/noacg-graphic/SKILL.md`, its generated
plugin copy and one `cli/CHANGELOG.md` entry. The owner approved acting on a design review of the
bench graphics, which looked at 31 briefs and found them failing on basics, not taste.

## What the skill now asks

In the review's priority order:

1. **Complete hand-in.** What the graphic exists to show gets a realistic sample default (the
   "safe sample or empty" bullet); step 4 presses each live action the brief names with
   `noacg screenshot --event` and looks at the state it airs; the user's real logo or asset is in
   place; a graphic whose action, field or asset fails is reported as not ready.
2. **Reading distance.** Decide what the viewer reads first, where it sits, how much picture it may
   cover and how far away it is read; size the primary type for that; back text with a surface
   that holds over bright, busy footage.
3. **Shape by job.** A quote, a poll, a scoreboard, a ticker and a holding screen each get their
   own layout, not one compact dark box with a small spaced label.
4. **Fixed slots** for scores, clocks, times and percentages.
5. **Long values per field**: two lines for names and titles where there is room, short team forms
   where tight, a ticker track with time for every word; shoot a very long and an accented value.
6. **A label appears once**: fixed labels never repeat or stack when values grow.

Items 1 to 6 are summed up in a new short section, "Made for the viewer". The opening line now
says the skill sets no house look, instead of saying nothing about the look. No colour, face,
size or timing was added, so `the default skill names no house look` in `cli/test/unit.test.mjs`
still holds. The section adds 22 lines; recipes and their index are unchanged.

## Checks run

- `node cli/scripts/build-skill.mjs --check`: the plugin copy matches the source.
- `cli/test/skill-recipes.test.mjs`, `cli/test/skill-version.test.mjs`, the skill tests in
  `cli/test/unit.test.mjs` and `scripts/toolkit-distribution.test.mjs`: pass.

## Not run

No test round, bench, headless agent run or judge was run for this change. Whether the text moves
the graphics is for a separate round the owner approves.
