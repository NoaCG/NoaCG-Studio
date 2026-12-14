# Agent live preview: see and adjust a graphic while the agent makes it

Issue #3437. Baseline: main `db9f6a9`, 2026-12-14; line numbers are of that revision. Parent:
[graphic creator in Claude Code](../graphic-creator-in-claude-code/spec.md) (agreed 2026-12-11,
phases 1 to 3 shipped in CLI 0.13.0). This spec inherits the parent's AC-1 to AC-6 as built,
finishes its AC-7 (AC-5 here), and covers only what the issue asks beyond them. Authority: none
yet; the owner approves this spec before anything is built (`work.json`, status draft).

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
2. **Position by hand, for scaffolded graphics.** The reference already asks an agent writing
   from scratch to put "the inset from the frame edge" in `:root` (`references/preview.md:94-96`).
   A scaffold places its root with literal values outside `:root`, written by `zoneDecls` per
   anchor (`src/templates/shared/base.ts:178-213`): `left` or `right`, `top` or `bottom`, or
   `calc(50% + Npx)` for a centred anchor. Tune gives none of them a control.
3. **Codex.** The reference names "the Claude desktop app's browser pane, an editor's built-in
   browser" and otherwise `--open` (`references/preview.md:26-29`). It does not name the Codex
   app's in-app browser, which OpenAI documents for previewing local pages, with visual
   comments and with Codex able to click and take screenshots there. Codex was only run as the
   headless CLI (`../graphic-creator-in-claude-code/evidence/phase-3-walk.md:50-54`).
4. **Not yet seen by a fresh user.** No fresh desktop-app session from one sentence and no
   `noacg save` of a graphic made this way (parent spec, "After phase 3", "Not checked").

Serves the agent scenario of the North Star (`docs/GOALS.md`): need, agent, package, on air,
with the fix made before the save rather than after.

## Goal

A user who wants to watch gets the graphic playing beside the conversation in Claude Code or
Codex, adjusts text, position and colour by hand, and points at anything else for the agent to
fix. A user who just wants the result sees nothing extra beyond one line offering the preview.

## Non-goals

- Rebuilding what the parent shipped: the page, the panel, Tune, selection, `preview status`.
- An editor: no layers, timeline, drag to move or property inspector (parent non-goal, kept;
  open question 2 asks whether to relax it for the whole graphic).
- A host-specific panel, an MCP verb or a hosted preview (parent non-goals, kept).
- A second position source. The wizard's zone and nudge (applied when a graphic is built) and
  the production's per-cue place and offset (`src/control/cueAdjust.ts`) stay; the preview
  edits the declarations a scaffold already writes.
- Writing field text into the package by itself. Typed text stays preview data until the user
  asks to keep it.
- A new `validate` rule.

## Key decisions

### Owner decisions (issue #3437)

1. **When the user wants**, the graphic shows in Claude Code (or Codex) as it is made, playing,
   with its buttons.
2. **Adjust by hand** (text, position, colour) **or point and ask** the agent to fix it.
3. **Optional, never in the way** of a user who just wants the result.

### Derived decisions (mine; each can be reverted on its own)

- **D1 Offered, not started.** By default the agent finishes as today and ends its report with
  one line offering the preview. A request in the prompt or at any later turn ("show me", "let
  me see it as you build") starts it once the folder exists and keeps it for the session.
  `SKILL.md:83` and the reference change with it. Revert: put back "with a person at the
  session, let them watch".
- **D2 Position edits the anchor values the graphic already has.** Tune gains a Position pair
  for the root rule: the horizontal and vertical length that `zoneDecls` wrote for its anchor
  (the `left`/`right`/`top`/`bottom` inset, or the pixel offset inside `calc(50% + Npx)`).
  Dragging the slider moves the graphic the way the anchor says; release writes only that
  number. No variable is added, so the root rule's anchor declarations stay the one place the
  graphic's default position lives (`src/templates/AGENTS.md`, `zoneDecls` anchoring). This widens
  the parent's write boundary (parent AC-5: a `:root` value or the speed, nothing else) by these
  declarations of the root rule only. A graphic with no anchored root (full-frame types) gets no
  Position pair. Revert: remove the pair; the boundary returns.
- **D3 Text by hand is the panel's fields**, already live. When the user says "keep this text",
  the agent writes the typed text as that field's default value. Text fields only: `fields` in
  `preview status` is the text an element shows (`references/preview.md:70`), which for a
  number, list, colour or image field is not the stored value. One line in the reference.
- **D4 Codex app's browser is named.** The reference lists it beside the Claude desktop app's
  browser pane. A Codex visual comment counts as pointing, like a click in the page. The Codex
  CLI and the plain Claude Code terminal keep `--open`.
- **D5 Proof is observed runs** for agent behaviour; the Position pair gets Node and browser
  tests.

## Acceptance criteria

Ordered so each step lands alone.

### AC-1: The preview is offered and starts only when wanted

In clean interactive runs (Claude Code in a terminal, Codex in the Codex app) with the skill
under test: a plain request ("a lower third for the guest") delivers the graphic with no preview
command and one offer line; the same request with "show me as you build" starts the preview once
the folder exists and says in one or two sentences what the page offers; answering "yes" to the
offer starts it then; a follow-up change in the same session reuses the running preview. Layer:
clean-agent runs, transcripts summarised in `evidence/ac-1-offer.md`.

### AC-2: Position moves the graphic for every anchor

For a scaffold at each anchor kind (left, right and centre horizontally; top, bottom and middle
vertically), Tune shows a Position pair; moving it moves the graphic at once in the expected
direction, and release changes only that number in `css/template.css`. A full-frame scaffold
shows no pair. A forged write to any other declaration is refused. The saved graphic, opened in
the studio and played in a production, sits where the preview showed it. Layer: Node tests in
`cli/test/preview.test.mjs` (read, write and refusal per anchor kind); the preview browser check
extended to drag a scaffold's Position; one observed studio open, `evidence/ac-2-studio.md`.

### AC-3: Text typed in a text field can be kept

After the user types into a text field, presses Update and says "keep this text", the field's
default `value` in the package's definition is the typed text, and the next `validate
--screenshots` on air frame shows it. A number or list field is not written from `fields`.
Layer: clean-agent run, `evidence/ac-3-keep-text.md`.

### AC-4: The Codex app shows it and takes pointing

In the Codex app on the owner's machine, with the skill and CLI under test: asking to see the
graphic opens it in the in-app browser; Play and a custom button drive it; a slider changes the
file; a click in the page, or a Codex visual comment, with "make this bolder" changes the element
meant. Layer: observed walk, `evidence/ac-4-codex-app.md`, naming versions, what each step showed
and what the host lacked.

### AC-5: The whole loop from one sentence, then saved

A fresh Claude desktop app session, outside this repository, from one sentence that asks to
watch: the graphic plays in the browser pane; the user moves it, retints it and points at one
element for a change; `noacg save` passes; the saved graphic's on air frame matches the
preview's frame for the same field values. This closes the parent's AC-7. Layer: observed walk
on the owner's machine, `evidence/ac-5-walk.md`; the frame match uses the parent's
`evidence/frame-compare.mjs` with its threshold stated.

## Open questions for the owner

1. **Offer or start by default?** Recommendation: offer in one line and start only when asked
   (D1), which reads "when the user wants" literally and keeps the fast path clean. If you
   prefer it started for everyone at the session, AC-1 changes to "starts unasked, adds at most
   two sentences", and D1 is dropped.
2. **Sliders only, or also drag the whole graphic on the page?** Recommendation: sliders only
   (D2) for now; they keep the parent's "no drag to move" and need no new page behaviour. If you
   want dragging, it writes the same two values, a criterion and a browser check come with it,
   and the parent's non-goal changes for the whole graphic (single elements stay out).
3. **May the preview write the root rule's placement (D2)?** Recommendation: yes; it is the one
   way to move a graphic by hand without a second position source beside the studio's nudge. If
   no, position stays with the agent ("move it up 40 pixels") and AC-2 is dropped; the parent's
   write boundary is unchanged.
