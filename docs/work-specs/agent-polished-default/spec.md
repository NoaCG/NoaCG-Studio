# Agent skill: a polished default and better reading of short prompts

Issue #3433. Baseline: main `dc69fd6`, 2026-12-14; line numbers are of that revision. Siblings:
#3434 (recipes per graphic type) and #3435 (a style profile in the account). Authority: the owner
approved this spec with its own recommendations on the issue, 2026-12-14 (`work.json`, agreed).

## Why

Real prompts during a show are a line or two, written in a hurry, with no examples: "a winner
lower third", "a timer in the corner". The issue reports that such a prompt gets a plain look,
and a premium look comes only when the user writes words like "premium" or "impressive". The
skill, by design, sets no quality target:

- The skill says it "does not tell you how it should look: the look is yours"
  (`cli/skill/noacg-graphic/SKILL.md:15`) and "By default NoaCG asks nothing of the design"
  (`SKILL.md:342`). That was the owner's decision D1 of 2026-10-02
  (`docs/work-specs/plugin-design-quality/spec.md:22`): no house look and no taste rules.
- The usual start is a scaffold "on a plain spine (design it)" (`SKILL.md:57`), and the one taste
  check, `references/critique.md`, runs only when asked (`SKILL.md:348-349`).
- Nothing measures short prompts. The 16 tuning briefs (`benchmarks/harness/tuning/briefs.json`)
  are 221 to 570 characters each and spell out tone, fields and stress values, as the sealed exam
  briefs do (`docs/work-specs/noacg-harness/spec.md` section 4.1).

Serves the North Star's agent scenario (`docs/GOALS.md`): need, agent, package, on air.

## Goal

A short prompt gets a finished, broadcast-ready graphic on the first try, with no questions
unless one answer would change the result. The look is restrained by default and plain words move
it. The user chooses how much the agent asks; a first-time user gets help without a
questionnaire. Each change is measured better on short prompts and no worse on long briefs.

## Non-goals

- Recipes per graphic type (#3434) and the stored style profile (#3435). This spec only reads a
  working mode or style from them once they exist.
- Making NoaCG's design guidelines (`references/design-notes.md`) the default, or adding a house
  look. The default is a quality bar, not a palette or a family.
- New validator rules, studio UI, or changes to the harness exam, its judge or thresholds.
- A separate prompt for Create with AI: the harness runs the same skill (harness AC-16).

## Key decisions

### Owner decisions (issue #3433)

1. **Build without asking by default.** Polished and broadcast quality but restrained, never loud
   or AI-looking. Words like "impressive" or "subtle" move it up or down.
2. **Read the intent of a short prompt** and fill the gaps with good defaults. Ask at most one
   question, and only when the answer changes the result (for example the on-air language).
3. **Three ways of working the user can choose**: just do it, a few questions, or an interview
   for every graphic. The choice is remembered (#3435).
4. **A first-time user gets help**: suggestions and short questions when needed, never a
   questionnaire.
5. **Be careful with taste rules.** Rules that are too fixed can make results worse than the best
   models do alone. Prefer examples and measured reviews over hard rules.

This narrows D1 of `plugin-design-quality`: still free design and no house look, but the
default now has a stated target; `SKILL.md:15` and `:342` change with it.

### Derived decisions (mine; each can be reverted on its own)

- **D1 The bar is a short statement of intent, not rules.** A few lines in `SKILL.md`: what
  "finished and restrained" means for a broadcast frame and what "loud" and "AI-looking" mean
  (decoration that serves nothing, gradients and glow by habit, every element shouting). No
  pixel sizes and no named fonts. Revert: delete the paragraph.
- **D2 Measure with short briefs.** A new set of 16 short briefs, one or two lines each, written
  the way people really type them, across the types the catalog knows, in
  `benchmarks/harness/short/briefs.json`. Pairs are judged by the frozen judge
  (`benchmarks/harness/judge/`) in both orders, as in the exam. The owner's verdict in the local
  gallery overrides the judge. The sealed exam stays untouched.
- **D3 One look, then fix.** On a first build the agent renders the graphic once and runs steps
  1 to 3 of `critique.md`, at most three changes, before it reports. This is the "measured
  review" form of decision 5; `critique.md`'s opt-in header changes to say so. The full critique
  with before and after frames stays opt-in.
- **D4 Intensity words.** "Subtle", "minimal", "clean" move the look down; "impressive", "bold",
  "premium" up, in any language. Revert: delete the line.
- **D5 What counts as a question that changes the result.** By default the agent assumes and
  says so in one line of the report: on-air language follows the prompt's language, and no brand
  means a neutral restrained palette. It asks only when the prompt points two ways, for example
  an English prompt for a show whose name is in another language. The delivery questions the
  skill already asks for a new production (`SKILL.md:142`, `:149`) go in the same message, so
  the user is asked once.
- **D6 How the working mode is chosen.** Until #3435 stores it, the user picks it with a sentence
  in the prompt ("ask me a few questions first", "interview me"). This follows the owner's
  direction in #3435 that a sentence in the prompt is enough and that there is no local file.
  Once the profile exists, the skill reads the mode from it, and a sentence still wins for that
  session.
- **D7 First-time help builds on the existing start** (`SKILL.md:36`, `agent-onboarding`). A
  prompt too thin to build gets that start and at most one question; a buildable one, a graphic.

## Acceptance criteria

Ordered so each step lands alone. Behaviour is shown on the branch's skill, then once on the
released CLI (AC-7).

### AC-1: Short prompts are measured before anything changes

`benchmarks/harness/short/briefs.json` holds 16 short briefs (D2), and a baseline run of today's
skill on them is recorded: delivered, judged airable, basic mistakes, and one frame per graphic
described in words. Layer: Node test for the brief file's shape; bench receipt in `evidence/`.

### AC-2: The default look is preferred on short prompts and no worse on long ones

With D1 and D3 in the skill, the frozen judge prefers the new graphics over the AC-1 baseline in
at least 11 of the 16 short pairs (ties count as not preferred). There are no new basic mistakes
and no new missing actions. On the 15 long tuning briefs (the hand-written OGraf one stays out,
as in the harness), the old skill is preferred in no more than 7 pairs. The owner's gallery verdict overrides the judge. Layer: bench receipt plus the
owner gallery (owner-accepted rung).

### AC-3: Intensity words move the look

Three short briefs, each plain, with "subtle" and with "impressive": the frozen judge finds no
basic mistake in the nine, and in the owner gallery the owner sees the expected order in at least
2 of 3. The judge has no measure of loudness, so that read is the owner's. Layer: bench receipt
plus the owner gallery.

### AC-4: A short prompt is built without questions

In clean agent runs (one Claude, one Codex) on six of the short briefs, the agent asks nothing
before building on at least five. Its report states its assumptions (language, brand, fields) in
one line. One brief that points two ways (D5) gets exactly one question. Layer: clean-agent runs,
transcripts summarised in a receipt.

### AC-5: The three working modes behave as named

The same short brief with "just do it", "ask me a few questions first" and "interview me": zero
questions; at most three in one message; one question at a time until the brief is complete.
Layer: clean-agent runs, receipt. Reading the mode from the profile is #3435's criterion.

### AC-6: A first-time user gets a start, not a questionnaire

A clean run whose first prompt is "make me a graphic" gets the start of `SKILL.md:36` and at most
one question. A clean run with a buildable short prompt gets a graphic with no questions. Layer:
clean-agent runs, receipt.

### AC-7: The published skill matches the source

`node cli/scripts/build-skill.mjs --check` passes, `noacg docs skill` from the released CLI prints
the new text, and AC-4 is repeated once on the released CLI. Layer: the release workflow's checks
plus one receipt.

## Open questions for the owner

1. **Should the one look-and-fix pass (D3) run on every first build?** It adds about one to two
   minutes per graphic (an estimate), and in Create with AI it spends budget that 8 of 20 exam
   sessions already ran out of (`benchmarks/harness/exam/REPORT.md`). Recommendation: yes, one
   round, at most three changes. If no, the default rests on the statement of intent alone.
2. **Is the AC-2 bar right?** 11 of 16 short pairs won, and no more than 7 of 15 long pairs lost.
   Recommendation: keep it. Sixteen pairs is a pilot, so your gallery verdict is the real gate.
   A higher bar means more tuning rounds; a lower one ships sooner on weaker proof.
3. **The on-air language: assume or ask?** Recommendation: assume the prompt's language and say so
   in the report, and ask only when the prompt points two ways (D5). If you want the agent to
   always ask when no language is named, AC-4 changes from "no questions" to "one question".
