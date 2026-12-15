# Ready is binding, fixed wording, viewing distance

Issue #3433, a follow-up to "Made for the viewer". A text change to the skill only:
`cli/skill/noacg-graphic/SKILL.md`, `references/hand-in.md`, their generated plugin copy and one
`cli/CHANGELOG.md` entry.

## Why

A six-build test round and a design review of its graphics found the layouts better than before,
but three gaps remained: work was handed in as delivered when it should have been called not
ready, fixed labels were exposed as operator text, and some content was too small to read at
viewing distance.

## What the skill now says

1. **Ready is binding.** A hand-in is `NOT READY` when a required asset is missing, an action or
   field fails, a fixed label repeats, or any state the agent looked at would be wrong on air. A
   stand-in logo the agent made counts as missing, unless the user supplied none and the hand-in's
   first line says so. A clean validate never overrides this. `references/hand-in.md` step 5
   points back to that rule.
2. **Fixed wording is not operator content.** Labels, headings and column headers are set once per
   show in the Data panel, like a breaking strap's label, and appear exactly once in every frame,
   the long-value shots included. Only changing content gets the long-value test. The long shots
   repeat whole words to reach length (`cli/src/coverage.ts`), so a ragged ending there is test
   input, not clipping.
3. **Judge at viewing distance.** The agent looks at the whole frame at reduced size: logos
   recognisable, figures readable, the main message easy; a ticker's longest story stays on
   screen long enough to read.

No colour, face, size or timing was added. The section grew by 9 lines, mostly by rewording the
existing bullets.

## Checks run

- `node cli/scripts/build-skill.mjs --check`, the skill tests, `skill-version` and
  `toolkit-distribution`: see the pull request.

## Not run

The test round for this change runs after it lands, as a separate owner-approved round.
