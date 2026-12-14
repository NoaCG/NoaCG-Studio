# Agent graphic recipes: proven know-how per graphic type in the skill

Draft for the owner's approval. Answers issue #3434. Related: #3433 (polished default and short
prompts), #3436 (consent and internal review). Outcome served: the agent door (docs/GOALS.md,
scenario 2: need, agent, graphics package in a production, on air).

## Why

The `noacg-graphic` skill is one instruction file and ten references
(`cli/skill/noacg-graphic/SKILL.md`, `references/`). It teaches the contract, the tools and
general operator rules ("Fields and behaviour" in SKILL.md: live or set once, a counter is a
number, a default is a safe sample), but nothing per graphic type. What a good timer, poll or
scoreboard needs on air is left to the model, so it builds what the brief literally says.

Example from real use: a timer that counts to a clock time ("Ends at 19:30") helped the operator
a lot, because nobody had to work out minutes and seconds by hand. The agent built it only
because the user asked. No registered type offers it today: the countdown type counts a number
of minutes (`src/templates/types/clocks.ts:122`, field `Timer (minutes)`), and no type declares a
target clock time.

The registry's types already carry fields, a state machine and buttons
(`src/templates/types/graphicType.ts:390`, `GraphicType`), and `noacg types <id>` shows them.
What they do not carry is the reasoning: which of those an operator uses live, what is missing
for real shows, and what to offer without being asked.

## Goal

When an agent makes a graphic of a known kind, it reads one short recipe for that kind and builds
what an operator of that kind of graphic needs, including the useful extras nobody asked for.
The main skill stays small, and every recipe has been measured on real briefs before it ships.

## Non-goals

- The look. Recipes say what the operator needs, never how it should look; the default look is
  #3433's. SKILL.md's "the look is yours" stays true.
- The review back office, consent setting and user-shared recipes (#3436).
- New graphic types or changes to existing types, catalog designs or the validator. A recipe
  points at what exists; promoting a recipe's extra into a type is a later decision (question 3).
- Recipes for the studio's built-in Create with AI. It loads the same skill
  (`docs/work-specs/noacg-harness/spec.md`), so it gets them for free, but it is not measured here.
- A recipe for every registered type. The first set is the issue's list.

## Key decisions

Owner's (issue #3434, binding):

- **O1.** One short, tested recipe per graphic type: what operators need from it, the fields and
  buttons it should have, and what to offer unasked (a timer offers an end time).
- **O2.** The agent reads a recipe only when making that type, so the main skill stays small.
- **O3.** Recipes are measured against real graphics before they ship (see #3436).

Derived (mine, open to the owner's overrule):

- **D1. One file per recipe in the skill's references**, `references/recipes/<id>.md`. The skill
  generator already walks subfolders (`cli/scripts/build-skill.mjs:90`, used at `:131` and
  `:222`), so the npm package, both plugins and the Skills API upload carry recipes with no new
  copy step. `noacg docs` serves a fixed topic list (`cli/src/commands/docs.ts:14`), so it gains
  `noacg docs recipe <id>`; the MCP `docs` command reads through the same function, so a
  client with only the MCP tool reaches the same text.
- **D2. A recipe is about a job, and names its starting point.** Where a registered type fits,
  the recipe says "start from `noacg types <id>`" and lists only what to add or decide on top
  (countdown, live poll, winner card, scoreboard, lower third and QR card exist in
  `src/templates/types/registry.ts`). Where none fits, it says what machine to author, pointing at
  `references/contract.md` §5e.
- **D3. One fixed shape, at most 60 lines each**: when to use it; what the operator does live;
  fields (live or set once, safe defaults); buttons; offer unasked (one to three items); what to
  read in `noacg inspect` before hand-in. The fixed shape is what makes a recipe testable.
- **D4. The index in SKILL.md is one short list**, a recipe id and the plain words that select it
  ("timer, clock, countdown to a time"), added under "Fields and behaviour". It grows SKILL.md by
  at most 15 lines in total, however many recipes exist.
- **D5. "Offer unasked" means build it in when it is safe and optional**, and say so in one line
  of the final report. An extra that could air wrongly when nobody touches it (a field with a
  sample that reads as a mistake) is offered as a question instead, within #3433's limit of at
  most one question per brief.
- **D6. Measured means a bench round, then a person.** For each recipe, five or more short briefs
  of that kind (one or two lines, the way prompts arrive during a show) run with and without the
  recipe, in the agent bench (`benchmarks/agent/`). The recipe's own checklist is read from
  `noacg inspect` output; a person judges the frames and buttons. Until #3436's review exists,
  that person is the owner or someone the owner names; afterwards the review feeds revisions.

## Acceptance criteria

Each criterion lands as its own pull request in this order; each one leaves the product working.

### AC-1: Recipes ship in every copy of the skill and are readable by command

`references/recipes/` exists with at least one recipe. `node cli/scripts/build-skill.mjs --check`
passes with it present in the plugin copy and the Skills API bundle. `noacg docs recipe <id>`
prints a recipe, an unknown id is refused with the list of ids, and the MCP `docs` command returns
the same text. Check layer: a Node test in the CLI test suite.

### AC-2: The skill stays small and the index cannot drift

A Node test fails when SKILL.md's recipe index is over 15 lines, a recipe is over 60 lines or
misses a heading of D3's shape, a recipe file is not in the index, or an index entry has no file.
Check layer: a Node test beside the skill build check.

### AC-3: The timer recipe ships, proven on short briefs

The timer recipe exists. On at least five short timer briefs that never mention an end time, the
graphics made with the recipe show, in `noacg inspect`, an input for a target clock time and
start, pause and reset buttons in at least four of every five; the same briefs without the recipe are
recorded as the baseline. The bench receipt is in `evidence/`, and a person's verdict on the
frames and buttons is recorded there. Check layer: a bench round in `benchmarks/agent/`, then
owner acceptance.

### AC-4: Each further recipe ships alone with the same proof

Countdown, poll result, question with QR, winner card, scoreboard and lower third each land in
their own pull request, each with AC-3's proof for its own checklist (four of every five briefs, a
baseline, a person's verdict). A recipe that does not beat its baseline does not ship. Check
layer: a bench round per recipe, then owner acceptance.

### AC-5: The agent reads only the recipe it needs, and nothing gets worse

In the bench transcripts, a brief of a known kind reads exactly its matching recipe, and a brief
with no matching kind reads none. Briefs outside the recipes' kinds (from
`benchmarks/agent/v1/briefs.json`) validate clean as often as before recipes existed. Check layer:
the same bench rounds, read from their transcripts.

## Open questions for the owner

1. **May recipes ship before #3436's review exists?** Recommendation: yes, gated by D6's bench
   round and your verdict on each recipe; the review later improves recipes that already work.
   If no, this work waits for #3436's back office, and AC-3 onward move behind it.
2. **Should an agent build the unasked extra in, or ask?** Recommendation: build it in when it is
   optional and safe, and name it in the report (D5); a short prompt during a show should not
   get questions. If you prefer asking, D5 becomes "ask once", and AC-3 checks for the question
   instead of the input.
3. **When an extra proves itself, does it move into the registered type?** Example: the countdown
   type gaining an "Ends at" field, so the studio's wizard and catalog get it too.
   Recommendation: not in this work; promote an extra only after its recipe's bench round shows
   agents build it reliably and you want it outside the agent door. If yes now, each such recipe
   adds a type change and its own catalog checks to its pull request.
