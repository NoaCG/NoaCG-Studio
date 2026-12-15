# Host page: what the presenter needs, on the presenter link

Draft for the owner's approval. Answers issue #2300. Baseline: main `b6c4b71`, 2026-12-15; line
numbers are of that revision. Authority: the owner decision of 2026-12-14 on #2300 (the shape
below); the decisions marked **derived** are this spec's and open to the owner's overrule. Nothing
is built until the owner agrees (`work.json`, status draft).

## Why

Presenters ask for the items they need on air (the question just shown, the quiz answer, a note
from the gallery) and the operator has no tidy way to send them. What exists today:

- **The presenter page** is `/join?pv=<slug>` (`src/join/main.ts:32`, `showPresenter` at `:58`).
  It shows the production name and two text cards, Now and Next, and polls every 5 seconds
  (`:113`). No graphics, no quiz, no interaction results.
- **Its server read** is `audience_presenter_by_slug` (`supabase/migrations/0035_audience_participation.sql:659`),
  security definer, keyed by the private `presenter_slug`. The client is `presenterBySlug`
  (`src/audience/audienceData.ts:604`), kept apart from the moderation backend on purpose (`:594`).
- **Now and Next** are pointers in `audience_state.presenter`, set per message from the
  Interaction tab's message menu (`src/components/home/ProductionAudienceWorkspace.tsx:3089`,
  written at `:1884`). Taking a message to air is a separate step; a taken message does not reach
  the host.
- **The link** is under Setup ▸ Links ▸ Presenter, marked Private
  (`src/components/home/ProductionLinks.tsx:71`).
- **Quiz items** are rows of a quiz data table (`src/model/shows.ts:2567`, with a Correct answer
  column). A quiz board is a graphic with a Correct or Selected answer field
  (`src/control/messageStaging.ts:84`). They air as ordinary cues; the host never sees the answer.
- **What is on air** is recorded server-side in the production's command log (`control_events`),
  readable by slug through `control_log_read` (`supabase/migrations/0136_control_log_read.sql`).
- **The playout page** is `ProductionPage.tsx` with sub `null`. Data and Interaction are
  workspaces that open in their own browser tab and are listed only when the production uses them
  (`src/components/home/ProductionShell.tsx:144`, route type `src/app/router.ts:62`).

## Goal

The presenter link becomes the host page. On one tablet the host sees, without asking:

1. Messages as they are taken to air.
2. Quiz items as they are taken, with the correct answer.
3. Graphics the operator chose for the host, as they are taken (a text graphic then works as a
   light prompter).
4. Interaction questions and their results before they air.
5. A short text note from the operator (for a broken earpiece).

The operator sets this up on a new **Host** tab. The playout page does not change.

## Non-goals

- No teleprompter: no script, no scrolling, no speed control.
- No change to the playout page, Take, the output, or exports. No new control there.
- No host input back to the operator (no replies, no buttons on the host page).
- No change to the public join page or to what it may read.
- No new link: the existing presenter slug is the host page's only capability.

## Key decisions

- **D1 The playout page writes nothing new** (derived). The host page reads what is already on
  the server: taken items come from the command log, interaction rounds and tallies from the
  audience tables. The Host tab is the only new writer. So an operator who never opens the host
  page runs exactly today's code on the playout page.
- **D2 The Host tab** (derived). A fourth workspace beside Data and Interaction, opening in its own
  browser tab like them, route sub `host`. Setup always lists it; the workspace switcher lists it
  only once the production has a host setup, the same rule as Data and Interaction. Setup ▸ Links ▸
  Presenter keeps the link as it is. The tab holds three things:
  - **Graphics for the host**: a checklist of the production's graphics. The production's message
    graphic (`Show.messageTarget`) and every quiz board start ticked; the operator ticks others
    (a lower third the host does not need stays off).
  - **Note to the host**: one text box, at most 200 characters, **Send** and **Clear**.
  - **Preview**: the host page as the host sees it, in a frame.
- **D3 One server state, one server read** (derived). A migration adds `host` to the allowlist of
  `audience_state` (beside `presenter` in 0035 at `:521`): `{ graphics: [{ id, kind }], note,
  noteAt }`, where `kind` is `message`, `quiz` or `chosen`, worked out by the Host tab from the
  production record. `audience_presenter_by_slug` is replaced by `host_view_by_slug(p_presenter_slug)`,
  which returns the note, the latest take of each listed graphic that is still on air (from
  `control_events`, out and clear remove it), and the open or last round with its question,
  options, tallies and correct option, plus Now and Next while they stay (question 2). Same security definer, same slug check, same generic
  "This link is not open right now." for every refusal.
- **D4 Quiz answers stay private** (derived). The answer reaches the host page only through
  `host_view_by_slug`, keyed by the presenter slug, which is private and never shown on the
  public join page. `audience_join_by_slug` keeps its capability discipline (0035 `:287`: never
  correct_option, tallies or presenter state) and does not read `host`. The answer on the host
  page comes from the taken cue's Correct answer field, or the round's correct option; no new copy
  of the quiz table goes to the server.
- **D5 The host page layout** (derived). Top: the note, large, until cleared. Then a card per item,
  newest first: label (Message, Quiz, the graphic's name, or Question), the text fields, and for
  a quiz the correct answer marked "Answer". Interaction results show as counts, marked "Not on
  air" until the result cue is taken. Read-only, readable at arm's length, dark background.
- **D6 Update speed** (derived). The host page polls every 2 seconds while visible (today 5), and
  stops while the tablet sleeps, as today. A note reaches the host within 3 seconds.

## Acceptance criteria

### AC-1: An operator who never opens the host page sees no change
The playout page, Take, the output and exports behave as on the baseline; the only addition is
the Host entry in Setup, beside Data and Interaction; the switcher lists no Host tab. Check: the configured suite's playout specs
pass unchanged, and a blank-page browser spec asserts no `tab-host` on a new production.

### AC-2: A taken message, quiz item or chosen graphic reaches the host page
With a host setup, taking a cue on a listed graphic shows its text on the host page within 3
seconds; taking it out removes it. A graphic not ticked never appears. Check: a journey in
`e2e/production-audience.spec.ts` (take, read the host page, take out).

### AC-3: The quiz answer is on the host page and nowhere public
A taken quiz cue shows its correct answer on the host page. The join page's read returns no
`host` key, no correct option and no tally. Check: a Node migration test in the style of
`scripts/audience-operator-migration.test.mjs` on the join and host functions, plus the AC-2
journey asserting the answer text.

### AC-4: Interaction question and results reach the host before air
An open round's question and live counts show on the host page marked "Not on air", before the
result cue is taken. Check: the AC-2 journey opens a vote and reads the host page.

### AC-5: The note reaches the host and clears
A note sent from the Host tab shows at the top of the host page within 3 seconds and goes on
Clear; more than 200 characters is refused on the tab. Check: the AC-2 journey.

### AC-6: The host page still says nothing for a wrong link
A wrong, revoked or unpublished presenter slug shows "This link is not open right now." Check: a
blank-page browser spec on `/join?pv=<bad>`.

## Open questions for the owner

1. **Chosen graphics: text or the real graphic?** The host page can show a chosen graphic's text
   fields, or render the graphic itself, which needs the output on the tablet.
   Recommendation: text. It is readable on a tablet, works as a prompter, and keeps the output
   link off the host's device.
2. **Keep Now and Next?** Taken messages now reach the host by themselves, so the Now and Next
   pointers on each message overlap with them.
   Recommendation: retire Now and Next in the same change, so the operator has one way to send a
   message to the host, not two.
3. **Phases.** Recommendation: phase 1 is the Host tab, the note, and taken messages and quiz
   items with answers (AC-1, AC-2 for those two kinds, AC-3, AC-5, AC-6); phase 2 adds chosen
   graphics and interaction results (the rest of AC-2, AC-4). Phase 1 alone fixes the broken-earpiece case and the quiz answer, which the owner
   called very important.
