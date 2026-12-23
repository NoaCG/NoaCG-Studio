# NoaCG Creator | From a producer's brief to a safe Studio rehearsal

Planning reference for a fresh branch from current main. No implementation, release,
migration or merge authority is granted here. The owner wants the incoming Claude Code
project to check the plan against current code, research alternatives, discuss the
decisions and show the final phase list before building. Keep this branch as evidence.
Bring across useful parts deliberately. Do not merge this reference branch.

## Outcome and authority

A producer without a graphics developer describes a show once, gets editable graphics
with the right operator actions, rehearses them, then adds them to a named Studio
production off air. A producer in a live show can prepare a last-minute timer without
disturbing Program or the next cue. Measure time to rehearsal and interventions.
Ten minutes for a complete show is a research question. Make no public speed or quality
promise until there is evidence.

**Owner requirements** below are decisions. **Proposed** items are engineering choices
to review. For factual claims, **Verified** means inspected code or recorded observations
within the stated scope, **Likely** means a hypothesis with evidence, **Unknown** means
more proof is required. These labels apply to the following paragraph or row. An
acceptance scenario describes future proof, never a current pass.

- **Owner.** Creator belongs in this repository. A small desktop window offers chat,
  canvas, Controls for rehearsal, selection, manual editing and undo. Start from a
  sentence, a voice transcript, an optional interview, brand, logo, reference, template
  or whole kit. Respect narrow edits. Keep the operating experience understandable
  without technical knowledge.
- **Owner.** Support personal Claude Code, Codex and Antigravity with Gemini from the
  beginning. Give them real sessions, tools and creative freedom. Share the NoaCG skill,
  CLI, validation, renderer and delivery with direct agents and the Claude plugin.
  Templates remain optional. Follow GUI's connection, permissions and undo patterns.
  Document each deviation and its reason.
- **Owner.** NoaCG stays free. No paid fallback. The only possible future sale is
  optional AI usage at cost, priced before consent, off by default. Exclude it now.
  **Verified** current main's `docs/GOALS.md` declares no paid surface. Reconcile this
  narrow future exception explicitly before any separate commercial work.
- **Owner.** Autosave local work with reversible history. Applying to Studio and operating
  Program each require an explicit operator decision. Keep the ordinary rundown,
  pinned actions, folders, quick access, individual fields and existing outputs.
  The owner now approves dashboard **prototypes** under the earlier paper-only gate in
  `docs/work-specs/show-control-surfaces/spec.md`. This authorizes measurement alone.
  Retain its release gate and record a separate decision before rollout.

## Baseline and evidence

**Verified** reference code `1fb22bbc3d64c01d054c334e92e30454a899999d` on
`codex/noacg-creator` was 30 commits ahead and 576 behind main snapshot
`1d415254c6b4341efae50c87da4b144b0c305651`. That main snapshot has no `creator/`
tree. Recheck upstream before working. Read current `AGENTS.md`, `docs/GOALS.md`,
`docs/work-specs/README.md`, `.agent-workflows/plan-create.md` and the agent-delivery,
show-control-surfaces and graphics-share-screen specs. Preserve production safety first.

| Status | Observation and limit |
| --- | --- |
| Verified | Earlier Windows QA on `4262379f0` recorded 82 checks and successful structured template create, name-only edit, animation, save and reopen with all three accounts. Custom Codex authoring failed. The ring clock moved on Studio Program. Local browser tests on the reference exercised real rendering with scripted agent responses. Those tests cannot establish real subscription repair. |
| Verified as reported | The owner's Windows summary for `1fb22bbc3` reports 103 checks, 91 screenshots and three recordings. All three structured paths passed. Custom creation, prepared scorebug repair and autonomous reporter repair each ended with “No checked draft was returned.” Standalone MCP reportedly exposed seven tools, scaffolded a graphic, returned five frames and wrote a checked draft. The timer fault recurred. Election staging and explicit correction worked. Both P1s remain open. |
| Unknown | The complete new Windows archive was unavailable to this planning session. On the Windows machine read SUMMARY.md, BUGS.md and REPORT.md first, then RESULTS.json, diagnostics, media and projects. Check build IDs and record every additional defect or gap before scoping fixes. Retain private evidence locally. |
| Verified | In the reference, creator/providers.mjs restricts Claude and Antigravity tools and starts a restricted ephemeral Codex process. creator/guidance.mjs requests structured output. Only Codex gets private source tools. creator/author.mjs polls progress and can discard the final explanation when no checkpoint exists. The configured allowlist names eight tools including reference_image. Reconcile the seven reported at runtime against the exact launch and inputs. |
| Likely | On-demand tool discovery may explain the failure. The independent review reports a Linux test with Codex 0.179.0-alpha.3 and a simulated model where tool_search exposed tools that direct scaffold could not call. “Call scaffold first” risks missing that step. Windows tool availability, invocation and the actual cause are unknown. |
| Likely | Hidden first layout may skip the design measurement. The reviewer reproduced a late one-row fallback with gt03 and gt04 and height changes with gt07 and gt08. On main, src/templates/shared/stageFit.ts can reserve one row after calibration. At 88 px × 1.2 this gives the observed 105.6 px inside a 400 px badge, about 147 px above centre. Which Studio transition triggers it is unknown. |
| Verified | Reference repair.js limits changes to CSS, handles one graphic at a time, samples the first four mapped records and discards the batch on failure. boardProduction.ts requires one unambiguous native cue per mapped graphic and excludes team and published shows. A local map is a prototype. |
| Verified as reported | Basketball used a count-up clock and lacked native actions. The quiz missed individual reveals, next question and full reset. The owner found voice input required an extra popup and start action. Earlier reports also flagged moving buttons, opaque fit messages, same-name data sources and raw ZIP errors. |
| Verified | Creator downloads a Studio pack or per-graphic OGraf ZIP. Main's api/_lib/me/graphicSets.ts and src/model/productionDelivery.ts already deliver graphics and off-air cues with permission, replay, revision, layer and timed-next checks. Existing-production adds support first or last and reject folder/pin handover. Board, shared data and binding transfer still need explicit design. |

## Proposed design and boundaries

1. A local host owns the window, agent sessions, permission requests, snapshots and
   approval. Each project has one editable folder per graphic plus shared assets,
   data and production metadata. Use the established graphic files and IDs. Keep
   preview isolated. No agent needs a running production to design.
2. Start with the Agent Client Protocol (ACP) as the common connection candidate.
   Inspect GUI's current pinned revision, provider adapters, permissions, session
   continuity and undo. Confirm licence and notices before reuse. Keep Apache-2.0
   attribution, applicable NOTICE and a change record if applicable. **Unknown**
   whether every adapter can enforce the same limits with an unmodified provider CLI.
   Prove each before selecting it. A documented native alternative must pass the same
   tests. Avoid protocol-specific forks of the creative workflow.
3. Use official provider sign-in. Creator never reads, stores or relays provider
   credentials. Show installed, signed in, tested and proven tool capabilities
   separately. Explain that commands run on this computer. Permit project reads,
   edits and bounded local NoaCG tools. Ask first for other commands, outside paths,
   installations or additional network destinations. Show the real boundary per
   provider. Stop unsafe operations when enforcement is absent. Project text, imported
   files and agent messages cannot grant permissions or authorize delivery.
4. Keep added instructions short. Point to the installed shared skill and named tools.
   Search by name if tools load on demand. Allow planning, native file tools and image
   inspection. A creation or edit requires changed files and passing validation of
   that exact revision. An unchanged review may report “no change” separately.
   Preserve versions before and after each turn. The user can discard or undo the
   whole project after restart. Local undo never silently reverses a Studio action.
5. Studio owns production copies, state and dispatch. A feed supplies values. Explicit
   approval governs shared updates. Keep graphics portable with OGraf. NoaCG owns
   cross-graphic behavior. Test changes to the upstream standard against a pinned
   checker and an independent renderer before updating supported versions.

## Acceptance and phase order

Use AC numbers as phase IDs. CA means repository checks on a qualified worker plus CI.
OW means a real owner device or trial. OW evidence remains required even if CI passes.
Use existing journeys where possible. Record build, command, observations, limitations
and reviewer against each AC. On the implementation branch create the version 2
`work.json` ledger from the agreed spec and add reviewed text receipts under
`evidence/` per the current procedure. This reference commit contains only the plan.
No run window, standing permissions, approval or completed evidence is implied.

### AC-1: The countdown stays centred throughout real Studio playout

**Depends on** nothing. CA and OW. Reproduce in the shared runtime on fresh main
before changing it. Trace font readiness, hidden or zero-size layout, calibration and
visibility in the Program iframe. Resolve the cause at the shared boundary. Avoid a
single-template CSS patch. Ask the owner whether to land this independently after proof.

- Browser regression for gt03, gt04, gt07 and gt08 with hidden-first and visible-first
  loads. After fonts and entrance settle, compare each design with its own good visible
  baseline. Proposed tolerance is one reference pixel for the clock centre and intended
  box at 1080p. Capture actual digit positions as well as computed inline height.
- In real Windows Studio Program repeat fresh import, Take, edit/update, pause/resume,
  Out, reload and re-take at 5.0 and 0.2 minutes. Run at least ten cycles per duration
  on the failing fixture. No displaced digits, timing/control regressions or hidden
  failures after restart. Keep long-name scorebug and late-created row tests green.

### AC-2: A Windows trace distinguishes missing tools from a failed check

**Depends on** nothing. Run beside AC-1. OW with CA protocol tests. Preserve the
packaged baseline. Use the same CLI version, real ChatGPT sign-in, empty project,
brief, tool server and permissions. First run unchanged. In a separate diagnostic
copy change only the instruction to discover deferred NoaCG tools by name. Repeat
both conditions with fresh sessions. Test creation, prepared repair and reporter repair.

- Compare standalone MCP with Creator. Record initialization, advertised and callable
  tool names, search, calls, errors, render/check attempts and the matching artifact.
  Retain a sanitized final explanation when missing, including cancellation or timeouts.
  Never persist credentials, raw account logs or project contents in public diagnostics.
- Deliver a comparison table with repeated outcomes and the first divergent step.
  Record confirmed, disproved or inconclusive with missing evidence and next experiment.
  A mock, standalone success or a changed prompt alone cannot close BUG-01.
  Stop at diagnosis on the old path. AC-3 and AC-5 must prove the replacement.

### AC-3: All three subscription agents make an editable graphic in a lasting session

**Depends on** AC-2 findings. CA adapter tests and OW on clean Windows. Compare
GUI and the providers' supported interfaces before committing to an adapter. Use
unmodified Codex, Claude Code and Antigravity. Record versions, sign-in method,
available tools and enforced permissions for each. The owner performs official sign-in.

- Each agent starts in an empty project, authors a custom graphic with real files,
  sees an actual frame, corrects a visible issue and passes the shared checks.
  A follow-up changes just the selected label. Reopen after process restart and
  continue with documented session resume or transparent context restoration.
  The graphic works with the agent closed. No template fallback counts as success.
- For each agent, exercise allow, deny, unanswered request, cancellation, quota loss,
  outside-folder access including linked paths, installation and unexpected network use.
  Show pending approval distinctly from completion. No unauthorized side effects,
  secret transfer or unannounced API spending. Disable an unenforceable operation.
- Compare full project file inventories and hashes before and after each turn.
  Test create, rename, delete, asset and data edits, interruption, concurrent change,
  undo and redo across restart. Keep snapshots outside agent write access.
  Demonstrate recovery without overwriting newer work.

### AC-4: One shared creation workflow survives the move to current main

**Depends on** AC-1 and AC-3. CA Node and browser journeys plus OW. Port selected
parts using the inventory below. Keep legacy projects readable. Back up, migrate a
copy, cancel, reopen and compare graphics, assets, mappings, controls and operation.
Retire the old primary route only after parity and rollback are demonstrated.

- Give Creator, direct CLI/skill and Claude plugin the same unseen brief. Record the
  same skill, tool and validator versions and equivalent field/action contracts.
  Play each result in Studio. Visual identity may vary. A new shared tool capability
  must reach every entry point without separate Creator design rules.
- In the built UI start from scratch, a template and a branded kit. Upload a logo
  or reference, inspect a proposal, select an element, change only its typeface,
  test actions and reopen. Preserve unrelated content, animations and functionality.
  Exercise readable invalid-ZIP recovery, distinct same-stem CSV/XLSX names, keyed
  refresh, missing columns, duplicate IDs, manual overrides and saved data paths.
- Research established dictation UX and reuse a supported solution. One Transcribe
  press starts capture subject to OS permission. Speech becomes editable text at the
  composer cursor. No application popup, extra start, auto-send or silent paid service.
  On real Windows test a spoken name with accents, edit, cancel, deny permission and
  retry. Show listening, stop and privacy information. Preserve unsent text.

### AC-5: The agent checks the requested show and improves it before approval

**Depends on** AC-4. CA regression fixtures and OW account trials. Before building,
derive a short list of requested actions and expected results. Exercise them in the
actual renderer. Present missing capabilities plainly. A short brief should receive
polished, restrained motion. Creativity and motion controls guide the prompt only.

- Check default, short, long, extreme, empty and multilingual values alone and together,
  including worst records beyond the first four. Inspect In, Hold/loop, each action,
  Update, Next, interruption, correction and Out. Verify off is clear. Grow or wrap
  lower thirds, retain fixed scoreboard anchors and approved short names. Report
  effective scaling, clipping, overlap and unreadability. Validation errors block.
  Measurements guide judgment. A known unreadable or misleading result stays unready.
- Review each graphic, a side-by-side set and simultaneous layers. A fresh reviewer
  sees the brief, action results and pictures without the author's reasoning.
  Use working copies, allow changes to any relevant project file, and compare
  fields, actions, states, data links and timing. Preserve them unless explicitly
  changed. Start with two repair rounds maximum and a declared time cap (proposed
  ten minutes per package). Retain the better version. Keep successful independent
  candidates if a sibling fails. Recheck dependencies and combined output before
  approval. No partial automatic commit. Stop leaves accepted work untouched.
- Recheck the 12 px reporter specimen at 1080p for legibility and the 20 px category
  floor. Verify basketball countdown, periods, +1/+2/+3, fouls, timeouts and undo.
  Verify individual quiz choices, correct reveal, scoring, next question preserving
  scores and full reset. Press every action, including rapid corrections.
- Run 20 previously unseen briefs per agent, recording first pass and assisted
  outcome, real elapsed time, disclosed plan usage or “unknown”, interventions and
  human judgment of usability without hand edits. Publish no unsupported claims.
  Report all 60 outcomes, including failures. Zero false completions. Agree the
  minimum usability threshold before trials. Repeat failed paths after fixes.

### AC-6: A reviewed delivery appears in the intended Studio rundown off air

**Depends on** AC-5 for acceptance. CA model, API and existing import journeys plus
OW Studio trial. Reuse agent-delivery, pack validation and Studio's write paths.
Verify local and signed-in handoff separately. Bind confirmation to destination ID,
production revision, reviewed contents and one operation ID. Validate permissions at
write time. Never give the agent publication credentials.

- Test upper-right **Add to Studio**, secondary **Export OGraf**, and NoaCG package
  download in the menu. Choose **New production** or **Existing production**, always
  by visible name. Show graphics, placement, layers, overlaps, bindings and **Off air**.
  Compare “Add to rundown” and “Add to playout” with five operators and five newcomers.
  Ask “Is it on air now?” before explaining. Any wrong answer requires retesting.
  Test “Added. Nothing is on air until you press Take.” and **Open in Studio**.
  Proposed safer wording for an active show is “Added off air. Program is unchanged.”
- Add one graphic and a package to empty and populated productions. Confirm the
  correct copy, fields, actions, shared data, stable IDs, pin/folder handling and
  board references after reopen. Respect existing cues, edits, insertion position,
  selection, timing and layer assignments. Reject unsupported placement or dependencies
  clearly before writing. Production copies remain independent. Updating a design
  already on air only affects its next explicit Take.
- Exercise double click, retry after lost response and deliberate repeat. One operation
  produces one result. A new intent offers **Update the one in this production** or
  **Add as new**. Verify occupied layer, auto-next hazard, stale summary, ambiguous
  target, broken binding, permission loss and cancellation all leave the show intact.
  Require a fresh review after a change. No silent rebase over a confirmed summary.
  During playout prove Program, media, timer and the next scheduled cue stay unchanged.
- **Verified** main caps the graphic-set request at 4,000,000 bytes in
  `api/_lib/me/graphics.ts`. `src/backend/assets.ts` uses per-user content-addressed
  assets. `supabase/README.md` documents a 50 MB user ceiling. **Unknown** deployed
  settings, media coverage and orphan collection. Measure real payloads, upload and
  download traffic before changing limits. Upload large assets first, reference them
  in a small request, deduplicate within the owner and show storage used. Keep the
  50 MB ceiling. Validate owner, size, content, type and integrity on the server.
  Test over-quota, interrupted, foreign and reused assets. Audit cleanup. If absent,
  plan delayed reclamation with a second reference check covering live, saved and
  in-flight uses. Never delete a referenced asset.
- Exercise the portable pack path and independent OGraf load, play, update, step
  where supported and clear. Check fonts, offline assets and transparency. Track
  upstream changes with pinned regression checks and candidate-version trials.
  Do not claim universal renderer compatibility or transfer of Studio boards in OGraf.

### AC-7: Operators can leave and return to the rundown without losing the show

**Depends on** AC-1 for prototype work. Start beside AC-3 through AC-6. Final
integration requires AC-6 and separate rollout approval. CA action and browser tests,
then OW operator study. Reuse the show-control-surfaces measurements.

- A board stores an arrangement of existing cue, folder and live-control IDs. Manual
  editing and agent proposals create the same editable format. Open locked. Use
  existing dispatch and state for rundown, boards and Companion. Test several cues
  for one graphic, several manually selected boards, renamed and missing targets,
  published and team contexts on an isolated test system with appropriate roles.
  Unsupported targets stay disabled. No retargeting by name or new board logic.
- The arrangement belongs to the production. View choice is personal and independent
  of OBS or CasparCG routing. Ordinary productions open unchanged. Compare Rundown,
  Split and Dashboard. Keep Next, Take and Out visible, buttons stationary under long
  labels, and overrides accessible. Verify keyboard focus and tablet use. Board use
  preserves the rundown position. Switching layouts does not alter live state.
- Run a 30-minute fictional election with video, sound, lower thirds, map, countdown,
  changing data, correction, a late graphic, an inert lighting cue and credits.
  Stage a district while two overlays are up. Both keep 67% until explicit Update all,
  then show 71%. Preserve unrelated edits and keep off-air layers off. Return to the
  scheduled cue. Exercise stale data, a concurrent editor, disconnection and recovery.
- Three operators each run with and without a board twice in mixed order (12 runs).
  Record completion and correction times, wrong takes, lost position, focus mistakes
  and scrolling. Require zero unintended takes and lost positions. Report the earlier
  gate separately (strip capacity or repeated gains on two workflows). One election
  and shorter pointer travel alone cannot establish that gate. Deliver a reversible
  opt-in recommendation, ordinary rundown fallback and rollback test.

### AC-8: A release decision is backed by the exact candidate

**Depends on** AC-1 through AC-6. AC-7 stays disabled outside the prototype until
separately approved and proved. OW release decision with CA receipts. Retest phases
1–6 on clean Windows machines against the signed candidate and record commit,
installer hash, signature, versions, account mode, failures, recovery and results.
Verify install, update, uninstall, permissions, restart, undo and a user-inspectable
diagnostic report with no credentials, private paths, raw prompts or customer data.
Require both P1s closed by real repeat tests and no unresolved release blockers.

**Unknown** provider permission for distribution. The owner will obtain written
confirmation from Anthropic for personal subscription use. This blocks external
beta, not development. Recheck current official OpenAI and Google terms for the
actual integration and document dates and scope. No external beta before all gates
pass. Production use requires separate real-show evidence and owner approval.

## Migration inventory

**Proposed** disposition for every tracked file under `creator/` at the reference
revision. Keep means reuse after comparing with current main. Change means preserve
the behavior or test while adapting its implementation. Retire means remove the old
responsibility after its replacement passes. Do not copy generated output or private
test material. Preserve all relevant regression coverage.

| File | Disposition and destination |
| --- | --- |
| `Controls.jsx` | Change to consume current Studio actions, preserving rehearsal isolation. |
| `Data.jsx` | Change source identity, refresh review and manual overrides. |
| `Icons.jsx` | Keep minimal familiar icons with accessible names. |
| `LayoutReview.jsx` | Change to show plain findings, combined views and independent proposals. |
| `QA.md` | Change to identify each build, test method and remaining gaps. |
| `QUALIFY.md` | Change to separate template, tool, permission and recovery proofs. |
| `Qualify-Agents.cmd` | Keep deliberate opt-in to real account tests and show quota use. |
| `README.md` | Change startup, supported modes, safety and delivery instructions. |
| `Start-Creator.cmd` | Keep development launcher until signed packaging is proven. |
| `THIRD-PARTY-NOTICES.txt` | Keep applicable credits and refresh with actual dependencies. |
| `Voice.jsx` | Change to inline transcription, cancellation and editable text. |
| `actionLabels.test.mjs` | Keep label parity and add sport vocabulary checks. |
| `actionLabels.ts` | Keep as a thin adapter for Studio event names. |
| `api.js` | Change to expose sessions, progress, approvals and typed errors. |
| `application.test.mjs` | Change to include cold reopen, project migration and narrow edits. |
| `author.mjs` | Retire disposable single-turn orchestration after AC-2. Preserve diagnostics. |
| `author.test.mjs` | Change to verify real file changes and the last checked revision. |
| `bridge.html` | Keep isolated renderer entry if still needed by the shared preview. |
| `build-info.mjs` | Keep source and lock identity. Add adapter and skill versions. |
| `build-tools.mjs` | Change to ship the canonical tools and validator once. |
| `build.mjs` | Change distribution assembly to use the same pinned shared artifacts. |
| `changes.js` | Change structured edits into optional template and manual operations. |
| `client.jsx` | Change to coordinate session, selection, approval, undo and delivery. |
| `controls.css` | Change to keep frequent controls stationary at tablet widths. |
| `controls.test.mjs` | Keep action tests. Extend with intended tasks and focus. |
| `data-ui.test.mjs` | Keep keyed correction tests and cover ambiguous filenames. |
| `data.css` | Keep compact review styling with room for source identity. |
| `data.test.mjs` | Keep rejection, identity, field ownership and round-trip tests. |
| `data.ts` | Change to use current shared data paths and typed bindings. |
| `delivery.test.mjs` | Extend to verified destination, retries and actual Program isolation. |
| `delivery.ts` | Change to call the shared save contract. Keep portable pack validation. |
| `dialogs.jsx` | Change connection and delivery UI. Remove paid selection and voice popup. |
| `disc-golf.json` | Keep as a regression example outside the generic production logic. |
| `draft-tools.mjs` | Retire the separate private tool dialect. Move useful inspection into shared tools. |
| `frames.jsx` | Keep selection overlays, isolating them from rendered output. |
| `guidance.mjs` | Retire mandatory JSON and no-tool instructions. Keep a short shared-skill pointer. |
| `index.html` | Keep lightweight app entry and local protection hooks. |
| `layout-review.test.mjs` | Extend to stress, mapped, layered and unchanged-review cases. |
| `motion.test.mjs` | Keep motion parity and add rapid interruption and recovery. |
| `motion.ts` | Keep shared motion integration. Avoid a second animation policy. |
| `package-windows.mjs` | Change to support reproducibility, signatures and clean-device checks. |
| `production-board.test.mjs` | Extend to stable cue IDs, repeated cues and missing targets. |
| `providers.mjs` | Retire restricted one-shot generation and paid API mode. Reuse safe discovery. |
| `providers.test.mjs` | Change to cover adapter capabilities, deferred tools, consent and no billing fallback. |
| `qualify.mjs` | Change to test custom creation, repair, session recovery and whole-project undo per agent. |
| `repair.js` | Retire CSS-only batch orchestration. Move bounded review into shared workflows. |
| `repair.test.mjs` | Change to cover retained candidates, cancellation and no partial acceptance. |
| `runtime.test.mjs` | Keep actual Studio parity and hidden-first regression coverage. |
| `runtime.ts` | Keep shared compiler and renderer integration. Minimize local behavior. |
| `safety.test.mjs` | Extend to untrusted input, path boundaries and unauthorized effects. |
| `server.mjs` | Change to the smallest local session host. Retain origin checks and loopback isolation. |
| `server.test.mjs` | Extend to interrupted sessions, protected operations and sanitized diagnostics. |
| `source.js` | Change ZIP and editable input handling to use project files and readable errors. |
| `storage.mjs` | Change revision backend to durable snapshots, conflict checks and legacy import. |
| `style.css` | Change only where session status and direct handoff need space. |
| `tour.js` | Retire special-case operation after shared data and action parity. |
| `tour.test.mjs` | Keep as end-to-end shared scorecard and correction regression. |
| `tourWorker.ts` | Change to a shared isolated feed reader with explicit network permission. |
| `transcribe.mjs` | Retire separate paid transcription from the default experience. |
| `verify-export.mjs` | Keep offline lifecycle verification using the shared CLI. |
| `voice.test.mjs` | Change to cover one press, permission denial, editing and no automatic send. |

## Non-goals, risks and open decisions

- No second authoring harness, library, operator state, package format, unrestricted
  dashboard scripts, macros, automatic board switching, token sales or live rollout.
  No broad merge of old Studio files, historical metadata, goal edits or generated
  plugin copies. Regenerate shared skill consumers through current tooling.
- **Unknown** if a single ACP adapter strategy provides safe equivalent access on
  all three providers. Compare tested behavior, permissions, support and licence
  obligations before committing. Never claim a sandbox that a provider cannot enforce.
- **Likely** “nothing is on air” could mislead during a live insertion. Test wording
  referring to the new items only. An explicit on-air data correction remains separate
  from applying a new graphic design.
- **Unknown** how many projects meet the ten-minute target or require hand repair.
  Return the measured distribution. Distinguish machine checks, scenario proof,
  owner acceptance and production proof using `docs/GOALS.md`.

## Phase notes

Planning handover only. The next session should show the owner the corrected phase
list before implementing. Record findings, decisions, traps and follow-on constraints
here as phases land. Obtain owner approval before any landing through the repository's
normal merge queue. No phase is marked complete.
