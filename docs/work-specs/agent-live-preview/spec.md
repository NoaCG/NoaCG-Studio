# Agent live preview: see and adjust a graphic while the agent makes it

Issue #3437. Baseline: main `db9f6a9`, 2026-12-14; line numbers are of that revision. Parent:
[graphic creator in Claude Code](../graphic-creator-in-claude-code/spec.md) (agreed 2026-12-11,
phases 1 to 3 shipped in CLI 0.13.0). This spec inherits that spec's AC-1 to AC-6 as built and
covers only what the issue asks beyond them. Authority: none yet; the owner approves this spec
before anything is built (`work.json`, status draft).

## Why

The issue reports that the user often has to save, add the graphic to a production and play it
out to find what is wrong. Most of the loop the issue asks for already exists:

- `noacg preview <dir>` plays the package on a local page with its own control panel (Play,
  Update, Next, Stop, every custom button) and follows every edit
  (`cli/src/commands/preview.ts`, `cli/src/preview/server.ts`).
- The Tune tab writes colours, sizes and motion speed back to the files
  (`cli/src/preview/tune.ts`). A click selects an element and `noacg preview status` tells the
  agent what "this" is (`cli/src/preview/frame.ts`, `references/preview.md`).

Four things in the issue's Direction are not met:

1. **Optional.** The skill starts the preview whenever a person is at the session, without being
   asked (`cli/skill/noacg-graphic/SKILL.md:83`), a choice made in the parent's phase notes.
   The issue says it shows "when the user wants" and is "never in the way".
2. **Position by hand.** No slider moves a graphic. Tune reads only the first `:root` block, and
   placement is written as literal `left`/`bottom` values in the root rule
   (`src/templates/shared/standard.ts:294-297`).
3. **Codex.** The reference names "the Claude desktop app's browser pane, an editor's built-in
   browser" and otherwise `--open` (`references/preview.md:25-28`). It does not name the Codex
   app's in-app browser, which OpenAI documents for previewing local pages, with visual
   comments and with Codex able to click and take screenshots there. Codex was only run headless
   (`../graphic-creator-in-claude-code/evidence/phase-3-walk.md:54`).
4. **Not yet seen by a fresh user.** No fresh desktop-app session from one sentence, no Codex app
   run, and no `noacg save` of a graphic made this way (parent phase notes, "Not checked").

Serves the agent scenario of the North Star (`docs/GOALS.md`): need, agent, package, on air,
with the fix made before the save rather than after.

## Goal

A user who wants to watch gets the graphic playing beside the conversation in Claude Code or
Codex, adjusts text, position and colour by hand, and points at anything else for the agent to
fix. A user who just wants the result sees nothing extra beyond one line offering the preview.

## Non-goals

- Rebuilding what the parent shipped: the page, the panel, Tune, selection, `preview status`.
- An editor: no layers, timeline or dragging single elements (parent non-goal, kept).
- A host-specific panel, an MCP verb or a hosted preview (parent non-goals, kept).
- Writing field text into the package by itself. Text typed in the panel stays preview data
  until the user asks to keep it.
- A new `validate` rule.

## Key decisions

### Owner decisions (issue #3437)

1. **When the user wants**, the graphic shows in Claude Code (or Codex) as it is made, playing,
   with its buttons.
2. **Adjust by hand** (text, position, colour) **or point and ask** the agent to fix it.
3. **Optional, never in the way** of a user who just wants the result.

### Derived decisions (mine; each can be reverted on its own)

- **D1 Offered, not started.** By default the agent finishes as today and ends its report with
  one line offering the preview ("Want to watch it play and adjust it? Say so."). A request in
  the prompt or at any later turn ("show me", "let me see it as you build") starts it once the
  folder exists and keeps it for the session. `SKILL.md:83` and the reference change with it.
  Revert: put back "with a person at the session, let them watch".
- **D2 Position is two Tune values.** Every scaffold writes its placement as two `:root`
  variables with a plain comment (for example `--inset-x: 120px;  /* distance from the left
  edge */`), used by the root rule in place of the literal. Tune then gives two sliders with no
  change to the preview. The skill tells an agent writing from scratch to do the same. The
  studio editor reads `:root` too, so the same values appear there. Revert: the literal returns.
- **D3 Text by hand is the panel's fields**, already live. When the user says "keep this text",
  the agent reads `fields` from `preview status` and writes it as the field's default. One line
  in the reference.
- **D4 Codex app's browser is named.** The reference lists it beside the Claude desktop app's
  browser pane. A Codex visual comment counts as pointing, like a click in the page. Codex CLI
  and the plain Claude Code terminal keep `--open`.
- **D5 Proof is observed walks**, not new automated tests for agent behaviour. The scaffold and
  Tune changes get Node tests; the agent behaviour gets recorded clean-agent runs.

## Acceptance criteria

Ordered so each step lands alone.

### AC-1: The preview is offered and starts only when wanted

In clean agent runs (one Claude Code, one Codex) with the skill under test: a plain request
("a lower third for the guest") delivers the graphic with no preview command and one offer line;
the same request with "show me as you build" starts the preview once the folder exists and says
in one or two sentences what the page offers; answering "yes" to the offer starts it then.
Layer: clean-agent runs, transcripts summarised in a receipt in `evidence/`.

### AC-2: Position moves with two sliders

A scaffold of each type has two placement variables in its first `:root` block, each with a
comment, and its root rule uses them. Tune shows them as sliders; moving one moves the graphic
at once and writes only that value. `validate` gives the scaffold the same result as before, and
the on air frame at default values matches today's scaffold frame. Layer: Node test over the
scaffold output with the CLI's `readRootVars`; the existing preview browser check for the live
change; the scaffold frame comparison in the bench receipt.

### AC-3: Text typed in the panel can be kept

After the user types into a field, presses Update and says "keep this text", the package's
default for that field is the typed text and the next `validate` shows it. Layer: clean-agent
run, receipt.

### AC-4: The Codex app shows it and takes pointing

In the Codex app on the owner's machine, with the plugin or skill and CLI under test: asking to
see the graphic opens it in the in-app browser; Play and a custom button drive it; a slider
changes the file; a click in the page, or a Codex visual comment, with "make this bolder"
changes the element meant. Layer: observed walk, receipt naming versions and what each step
showed, including what the Codex app lacked.

### AC-5: The whole loop from one sentence, then saved

A fresh Claude desktop app session, outside this repository, from one sentence that asks to
watch: the graphic plays in the browser pane; the user moves it, retints it and points at one
element for a change; `noacg save` passes; the saved graphic's on air frame matches the
preview's frame for the same field values. Layer: observed walk on the owner's machine, receipt;
the frame match uses the parent's `evidence/frame-compare.mjs` with its threshold stated.

## Open questions for the owner

1. **Offer or start by default?** Recommendation: offer in one line and start only when asked
   (D1), which reads "when the user wants" literally and keeps the fast path clean. If you
   prefer it started for everyone at the session, AC-1 changes to "starts unasked, adds at most
   two sentences", and D1 is dropped.
2. **Position by sliders, or also by dragging the whole graphic?** Recommendation: sliders first
   (D2): they write a value that already exists and need no new page behaviour. If you want
   dragging, a later step adds it: dragging the whole graphic writes the same two values, and a
   new criterion and a browser check come with it. Dragging single elements stays out.
3. **Should the placement variables become part of the style contract?** Recommendation: no;
   scaffolds and the skill write them, and nothing fails without them. If yes, `contract.md`
   lists them beside `--scale` and the editor can rely on them, at the cost of a contract change
   every graphic is then measured against.
