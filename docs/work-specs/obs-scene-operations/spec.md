# OBS scene operations

Status: agreed with the owner on 2026-12-09 after the owner's own test of OBS scenes in OBS.
Revised the same day after an independent review against `main` at `ca11ec746`; every code
claim below was rechecked at that commit. The owner then ruled on R1, R2 and R3. Plan name
`obs-scene-operations`. Built in four phases (Phase notes). Child of `docs/work-specs/obs-scenes/spec.md`; the rules it
amends are named under "Amended rules".

## Why

OBS scenes work: a rundown folder marked as a scene has its own browser source link, and its
graphics follow the OBS cut. Operating them is still awkward. The owner's test found:

- The Live dock is the right idea, but its buttons feel slow and it does not say clearly which
  production it controls.
- With OBS Studio Mode on, the operator cannot see or prepare the Preview scene in the dock.
- The playout page's monitors are of little use with scenes.
- A graphic used in several scenes has to be taken once per scene.
- A scene has no "normal look" the operator can restore with one press.

Goal: one person can run an OBS production from the dock alone, and a second person can follow
and prepare graphics from NoaCG, without any new mode, selector or publish step, and without a
press ever doing something on air that its button did not say.

## Evidence (main at `ca11ec746`)

**The dock**
- `src/components/home/LiveDock.tsx:157-160`, `ProductionPage.tsx:4969-4972`,
  `src/control/verbDispatch.ts:131-142`: a dock button calls the `take-cue` dispatcher a
  Companion key uses. The dispatcher is a toggle: it chooses Take or Out from the cue's state at
  dispatch. The page drops a press whose cue state no longer matches the button.
- `src/control/liveDock.ts`: the dock lists the scenes on Program, or one picked scene.
  Preview is not shown. The header shows the production name only.
- `src/app/router.ts:93-94`: `#/dock` with no id opens the productions list today.

**OBS position**
- `src/output/main.ts:536-557`, `src/output/sceneScope.ts:113-157`: a scene link reports
  Program, Preview or hidden through Presence, from OBS's source events. It is a report only and
  changes nothing on air. No event arrives at load, and hiding or showing a source inside a
  scene emits one without a cut. The state starts unknown.
- `src/control/livePath.ts:376-378, 427-442`, `sceneScope.ts:85-89`: Presence is per production
  and carries no machine identity. `seen` is the first 12 OBS scene names the link was on
  Program in since it loaded. It is a history, not current membership.

**A press**
- `src/control/graphicVerbs.ts:589-598, 624-635`: an unpublished press completes locally. A
  published press moves the local monitor at once; the air marker moves when the server answers.
- `src/control/failedSends.ts:30-68`, `graphicVerbs.ts:668`: an attempt with no answer is cut at
  1.5 s and resent inside a 4 s window. A command can commit after its answer is lost ("may
  have reached air; not confirmed"). Stop sending exists (`LiveDock.tsx:175`).
- `supabase/migrations/0071_command_sequence.sql:400-434`: the server refuses a press as
  `stale` when another screen changed a graphic this page had not seen.
- `src/control/cueItems.ts:48-52`, `src/control/commandRoads.ts:40-53`: one Take is three rows
  (update, play, cue) under one client id. Each consumer applies an id once. The server does
  not deduplicate.
- `src/control/ografOutcome.ts:130-134`, `graphicVerbs.ts:823-840`: a Take sends Outs to other
  graphics on its layer only when one of the pair is an imported OGraf package. The list is
  built over the whole production, so such a Take in one scene can out a graphic of another
  scene or of none. (Since #4554 two NoaCG graphics replace each other too, within one scene's link:
  `layerPeers`.)
- `docs/work-specs/live-publishing/evidence/phase-9-latency-diagnosis.md:56-67`: send to answer
  was 205 ms median and 1,005 ms p95 for answered attempts by one taker in one staging run, and
  324 and 1,523 ms with three people.

**Scenes, joins and All out**
- `src/model/obsScenes.ts:55-65`: a folder is a scene only when it is marked. A folder always
  holds at least one cue. Scenes are keyed by pool graphic: a graphic used by a scene is that
  scene's, also for a cue outside every folder (`obs-scenes` C5).
- `src/control/sceneJoin.ts:73-108`, `ProductionPage.tsx:1355, 3542-3576`,
  `obsScenes.ts:108-119`: a publish that adds a graphic to a scene already takes it ("join"),
  on a pressed and on an automatic publish. The page waits up to 20 s for the scene's links to
  report the publish, then sends anyway. It takes the first cue of that graphic inside that
  scene. It re-takes a graphic that is already up, and skips one whose air changed since the
  publish. The Take is the operator's own, so it also shows on the whole-production link.
- `src/control/additivePublish.ts:186`, `src/control/autoPublish.ts:24-27`: the publisher for
  added graphics refuses an addition inside a scene. Automatic publishing runs only with two
  deployment switches on. Their production state is not verified here.
- `graphicVerbs.ts:1143-1149`, `src/control/allOut.ts:24`, `folderPlayout.ts:487-505`: All out
  leaves scene graphics on and keeps a scene folder's place.
- `src/model/obsScenes.ts:127-200`, `obs-scenes` R6: a graphic removed from a published scene
  leaves that link at the next publish, on air or not. A write that would repoint a cue to
  another scene's copy is refused while this page has that cue on air. The production's own
  picture graphic is never copied.

**Monitors and links**
- `ProductionPage.tsx:1767-1776, 2853-2869`, `PlayoutMonitors.tsx:336-503`: PREVIEW composes
  one cue (the selected or the staged one). PROGRAM builds the whole local pool with no scene
  scope, and also carries the server-slot badge, a clip still, the stale tag, and the air-state
  chip with Stop sending.
- `src/output/main.ts:234-306, 494-509, 1012-1017`, `src/output/stage.ts:615-620`: a real
  scene link reads the whole production, scopes it, builds one iframe per native graphic, joins
  Presence as an output, polls its live graphics once a second and plays Program sound.
- `e2e/output-scene-link.spec.ts:333-408`: twelve hidden scene pages each draw their graphic.
  It is a correctness test and measures no cost.
- `src/components/home/FolderRow.tsx:189-193`, `ObsScenesSettings.tsx:38-74`: a scene folder
  already offers "Copy scene link", and Playout settings lists every scene link and the dock
  link.
- `PlayoutPanel.tsx:192-221`, `sections/ProductionsSection.tsx:603-617`: the template file
  download exists only in the Playout panel's "Browser source" row. The whole-output URL can
  also be copied from the production's card on Home.

**Records**
- `src/model/shows.ts:78-83, 124, 186-204`: several cues with different values can use one
  pool graphic; air is keyed by graphic.
- `src/control/hostedControl.ts:492-501`: a published scene is read as id, name and graphic
  names only. `src/packs/graphicsPack.ts`: packs carry no scene membership.
  `src/export/showExport.ts:377-391`: with `settledScenes`, the HTML overlay export starts every
  scene graphic settled from load.
- `src/components/AGENTS.md`, `src/components/home/AGENTS.md`: playout behaviour lives in a
  Node-runnable `src/control/` module, and `liveCue` has one owner, the session's `air` part.

## Owner decisions (2026-12-09)

- **O1** No Live Production Mode. Automatic updates after the first publish are finished and
  switched on through `docs/work-specs/live-publishing` (its O1). Whether a production is live
  is derived from activity, never set by a button. Both belong to that track, not to this plan.
- **O2** No Preview and Program selector. The dock shows the Program scene and the Preview scene
  together and follows OBS by itself.
- **O3** One permanent dock link. The dock remembers its production on that OBS machine.
  Switching is an explicit press and is refused while something is on air. See R2.
- **O4** A graphics multiview with one card per scene replaces the two monitors when OBS scenes
  is on, and also opens in its own tab, where it is view-only. See R3.
- **O5** Shared collections: a collection with its own link, added to several OBS scenes with
  "Add Existing", is the normal way to share a graphic across scenes.
- **O6** A scene has a ready look. Graphics are base or on demand. A scene turns its base
  graphics on by itself, and the dock has one Ready button per scene.
- **O7** With OBS scenes on, the Playout panel drops the whole-production browser source link
  and carries the scene links, the dock link and the multiview link instead.
- **O8** Build order: dock basics, multiview, shared collections and Ready, permanent dock link.

## Owner rulings after the review (2026-12-09)

The owner accepted the default of each ("I accept the defaults"). The alternatives stay
recorded so a later change knows what was weighed.

- **R1 Preparing in Preview.** OBS position is a report, and OBS can cut between a button being
  drawn and its press landing. NoaCG cannot promise that a press made "in Preview" lands while
  the scene is still in Preview. Two honest designs exist:
  (a) every button says Take or Out, each block shows its reported OBS position, and a press
  acts on that scene's link at once, wherever OBS has it by then;
  (b) changes to a scene stay in the dock until an explicit Take, so nothing reaches any link
  before that press.
  **Ruled: (a).** It is the simplest, it matches how scene links already work,
  and (b) adds a staged state the operator must remember to send.
- **R2 What blocks switching the dock's production.** O3 says "refused while something is on
  air". With O6 a prepared production always has base graphics on, also in hidden scenes, so
  the literal rule would refuse every switch until the show is dismantled.
  **Ruled:** a switch is refused while a send is pending or unconfirmed, while
  the air state has not been read since load or reconnect, or while any link of the current
  production reports Program or an unknown position. Otherwise it asks once, naming both
  productions and how many graphics stay on in the one being left.
- **R3 The cue Preview monitor.** O4 replaces both monitors. The PREVIEW monitor is the only
  place that shows the selected cue with its typed values before a Take.
  **Ruled:** the multiview replaces PROGRAM; the cue Preview stays as the first card.

## Derived decisions (revertible; each says how)

- **D1** A press paints a sending state within 100 ms. Revert: remove the pending state.
- **D2** (replaces the first version's Show and Hide) Buttons say Take and Out everywhere.
- **D3** Ready shows what it will do and needs a second press when its scene reports Program
  or an unknown position. The dock has no scene-wide Out.
- **D4** A graphic with no stored role is base. That is what the existing join already does.
- **D5** (replaces the first version's "Share it" question) The first version of sharing is a
  mark on an existing scene folder. Moving a graphic into a shared collection is later work.
- **D6** The multiview is for signed-in users who can open the production.
- **D7** The dock's remembered production is a new browser storage key, per account.
  `#/dock/<id>` keeps its meaning. Bare `#/dock` changes meaning: today it opens the productions
  list, after phase 4 it is the dock.
- **D8** The whole-production link and the template file move to Playout settings and are
  proven to work there before the Playout panel row is hidden.
- **D9** If the multiview misses the cost limit in AC-5, it ships as a status grid with a live
  picture for the selected card only.
- **D10** A base join is held, not sent, when its scene reports Program at send time; the scene
  then reads "Not ready" and the operator presses Ready.
- **D11** (#3380, 2026-12-11) The multiview, on the page and in its tab, keeps drawing the
  published scenes, not the saved record. An OBS scene's browser source draws only the published
  output, so a card drawn from the saved record would show a graphic that cannot air in that scene;
  the page's card names it in words instead ("1 graphic waiting for publish", AC-5). The publish-again
  friction belongs to publishing (#3389, not built): a graphic added to a published scene is to go
  out by itself, as new graphics outside scenes already do, and the cards follow that publish.
  Revert: on the page, feed `multiviewCards` the saved scenes as `published` (the tab has no saved
  record).

## Behaviour

### AC-1: The dock names what it controls

The dock header shows the production name and its team or "Personal", and "Not published" when
that is the case. A name too long for the column is shortened and carries the full name in its
tooltip.
Check: a journey in `e2e/output-scene-link.spec.ts` over four fixtures: a team production
opened cold, a personal one, an unpublished one and one stored only in the browser. It reads
the real tooltip of a shortened name.

### AC-2: What a press shows, and what it can never do

- **Bound press.** A dock press carries the production, the cue and the action its button
  showed (Take or Out). It is never a toggle. If the cue's state no longer matches, the press
  is refused and says so. Two Take presses, from any mix of dock, playout page and Companion
  key, never produce an Out.
- **States.** A button shows one of: sending (first paint within 100 ms of the input), the new
  state once the server has logged the command, refused with the reason, or not confirmed when
  no answer came. While not confirmed, the button offers no new action; the page reconciles by
  the command's id against the log, and Stop sending stays available. The server's stale-press
  refusal is unchanged.
- **Output confirmation** stays where it is today: the playout status and the scene's load
  state say whether the outputs ran the command. A logged command is not shown as "on air in
  OBS".
- **One logical action.** One press is one command id. It may write several rows. A renderer
  plays it once, also when the command committed after its answer was lost and was resent.
- **Unpublished.** A press completes locally and shows the new state at once.
- **No cross-scene Out.** A Take of a scene graphic that would send an Out to a graphic of
  another scene, or of no scene, is refused and names that graphic and the shared layer. The
  rundown warns about such a layer clash before air. Replacement inside one scene is unchanged.

Check: a Node test on the control module for the bound press, the four states and the
cross-scene refusal. One journey with a stand-in backend that measures first painted feedback
from the input event, drops an answer after the commit, and races two pages and a Companion
key on one cue; it counts command ids in the log and plays on the renderer.

### AC-3: Program and Preview together (R1)

- Blocks, in order: every scene whose link reports Program, in rundown order, marked Program;
  then every scene reporting Preview, marked Preview; then the other scenes, folded and
  openable. A shared collection (AC-7) is its own block and is always shown.
- A link that reports both positions is shown once, as Program.
- With Studio Mode off there is no Preview block.
- A scene with no report yet is listed unmarked. While no scene has reported, one line says
  the OBS position is unknown. When Presence is lost, marks are removed, not kept.
- Blocks follow OBS without a press. A block moving does not move focus or change which cue a
  button under the pointer belongs to: a press started on one cue never lands on another.
- Every button says Take or Out. A press acts on that scene's link at once. If OBS cut the
  scene to Program before the press landed, the change is on air; the block's mark is the
  operator's information, not a guarantee.
- A press in one scene's block changes no graphic of another scene's link (AC-2).

Check: Node tests on `src/control/liveDock.ts` for Studio Mode off, no first event, all
hidden, mixed unknown rows, several Program links, one source in both positions and a
disconnect. A journey with two scene links whose reported positions the test drives, including
a cut between pointer-down and dispatch; it observes both output stages.

### AC-4: The dock matches the playout page

The dock uses the playout page's colours, type and state marks. At 300 px wide, with 12 scenes
and names of 40 characters, every control is fully inside the column, visible, focusable and at
least 24 px high, also while blocks reorder during a cut.
Check: a blank-page browser spec that reads each control's real bounds, visibility and focus,
not only the absence of a scrollbar. The owner judges the look.

### AC-5: The multiview on the playout page

**When it shows**
- OBS scenes off: the two monitors, unchanged.
- OBS scenes on and no folder marked: the two monitors, unchanged, and one line that says no
  folder is an OBS scene yet.
- OBS scenes on and at least one scene: the cue Preview card (R3), one card per scene and per
  shared collection, and a Program card when the production has graphics owned by no scene,
  server cues or a clip. Ownership is by pool graphic, not by where a cue sits.

**A card**
- appears as soon as the mark is saved, before any publish;
- shows the scene name, its reported OBS position, its load state, how many of its graphics
  are on, and "Not ready" when AC-8 says so;
- draws the scene from the **published** scope, settled and silent. Membership that is saved
  but not published is named in words ("2 graphics waiting for publish"), never drawn as if it
  were live. Before the first publish the card says "Not published" and has no picture;
- copies its link only once the published output carries the scene;
- selects its scene in the rundown when clicked.

**Kept from the monitors:** the air-state chip, the not-confirmed state and Stop sending, the
stale tag, the server-slot badge and the clip still stay visible on the page.

**How it is built:** the cards use the page's one production read and one log follower. A card
is a monitor stage over the scoped published payload; it is not a real scene link, does not
join Presence as an output and plays no sound. A card outside the visible area holds no
frames, and is rebuilt from the current state when it scrolls back, with no entrance.

**Cost limit, measured before phase 2 lands:** 12 visible cards of 5 native graphics each,
during playout, against the same show with the grid closed: press to output p95 at most 50 ms
worse, no main-thread task over 200 ms during a Take, and a card shows an air change within
500 ms. Missing any of the three ships D9 instead. The numbers are recorded in Phase notes.

Check: a journey that takes and outs cues and reads, per card: settled drawing, a running
clock that does not restart, the renderer's play count, mounted frames off screen, selection,
the copied link, the stale state and unpublished membership. A scheduled measurement for the
cost limit. Equal payloads or equal final pixels are not accepted as proof.

### AC-6: The multiview in its own tab

A link in the Playout panel opens the multiview alone at its own address. It shows the same
cards and follows air and OBS position live. It sends no command, publishes nothing, claims no
panel or Companion lease, does not announce itself as an output, and ignores playout keys. A
user who cannot open the production gets the sign-in prompt or a plain refusal.
Check: a journey that opens the address directly as an allowed and as a denied user, presses
the playout keys, takes a cue elsewhere and sees the card change, and asserts zero commands,
publishes, output announcements and lease claims from the tab.

### AC-7: Shared collections (first version)

- A scene folder can be marked Shared. Nothing else about it changes: same link, same cues,
  same air state. Unmarking is the reverse. Neither sends a command.
- A shared collection is its own dock block, always shown, and its own multiview card.
- One Take or Out changes it in every OBS scene whose source is that one browser source. That
  is OBS's "Add Existing"; NoaCG does not create or check OBS sources.
- The card and block show "Seen on Program in: ..." from the link's history. It is labelled as
  history and never used to decide anything.
- When more than one instance of the link reports at the same time, the row says how many. The
  guide explains that Add Existing gives one instance per OBS and that separate loads stay in
  step only through the shared air state.
- No graphic is moved by marking. Existing per-scene copies, cue ids and links are untouched,
  the copy refusals of `obs-scenes` stay, and the production's own picture graphic is still
  never copied.

Check: Node tests beside `scripts/obs-scenes.test.mjs` and `scripts/obs-scene-copies.test.mjs`
for the mark, a team merge and old copies. A journey with one instance and with two instances
of a shared link. These drive reported rows; real Add Existing behaviour is an owner check in
OBS and is unverified until then.

### AC-8: Base graphics and Ready

**The role**
- The role belongs to the scene-owned pool graphic: base or on demand. A missing role is base.
  It is set in the rundown.
- Loading, upgrading, importing, merging or republishing a production sends no command because
  of a role.

**The join (amends the existing one, one path for every publish)**
- A publish that adds a base graphic to a scene takes it, as today: the first cue of that
  graphic inside the scene supplies the values, the page waits up to 20 s for the scene's links
  and then sends, and the Take also shows on the whole-production link.
- New: an on-demand graphic is never joined. A graphic that is already on is left as it is. A
  join whose scene reports Program at send time is held (D10).
- A delayed or automatic publish follows the same rules at the time it sends.

**Ready**
- Ready is the difference between a scene's state and its ready look: a Take for each base
  graphic that is off, an Out for each on-demand graphic that is on, nothing for a graphic that
  is already right. Server and control cues are not part of it. Values come from the same cue
  the join uses.
- With no difference the button is not offered and the scene reads ready.
- The button states what it will do ("Take 2, Out 1"). For a scene reporting Program or an
  unknown position, a second press confirms exactly that list. If the scene, its air state or
  its position changes before the confirm, the confirm is void and the new list is shown.
- Each command reports on its own, and a refused one stops nothing else. One with no answer, or
  dropped because the connection was down, ends the list (#4830). Either way the scene
  reads "Not ready" with what remains; nothing is retried by itself.
- A multiview card and a dock block say "Not ready" while a difference exists.
- All out is unchanged, including that it leaves scene graphics on.

Check: Node tests on the control module for the difference, the void confirm and the held
join. A journey that counts every play and stop on the scene link and on the whole-production
link for: already ready (zero), a hidden scene, Program with confirm, a cut during the confirm,
a failed command and a network drop. All out has its own assertion.

### AC-9: The permanent dock link (R2)

- Bare `#/dock` is the permanent link. Signed out, it shows the sign-in prompt. Signed in with
  no pick, it lists the account's published productions, own and team; productions stored only
  in the browser are not listed and one line says why.
- The pick is stored in that browser profile, per account. It survives an OBS restart. No
  other page, account or device can change it.
- A pick that was deleted, unpublished or lost to revoked team access is named as such, and
  the list is shown. Nothing is sent.
- Switching is refused, with the reason, in the cases of R2. Otherwise it asks once, naming
  both productions. A switch sends no command to either production. It ends the old
  production's session and releases its panel lease before the new one starts, and the
  conditions are read again at the moment of the switch.
- When no link of the picked production reports, the dock says "No links reporting for this
  production". It makes no claim about what OBS shows.

Check: a journey over a profile restart, an account change, revoked access, an unpublish, lost
Presence, a pending send and a Companion handover; it reads both productions' logs for zero
commands. A Node test for the refusal rule. Behaviour of a real OBS browser profile is an owner
check and is unverified until then.

### AC-10: The Playout panel with OBS scenes on

- Phase 1: with at least one scene, each scene row has a control that copies its link, and the
  panel has a Live dock row with Copy. The whole-production link and the template file are in
  Playout settings (D8). Only then is the "Browser source" row hidden.
- Phase 2: the panel has a link that opens the multiview.
- With OBS scenes off, or on with no scene, the panel is unchanged.

Check: a journey in the playout panel's existing E2E file that asserts the exact clipboard
text of every copy, opens each linked address, and runs the template download with no scene,
before the first publish, with scenes off, and in a production that also feeds another playout
system.

### AC-11: The pinned live controls in the dock

- One card per graphic whose controls are pinned on the production page, in pin order, under the lines
  about links and data and above the cues. Nothing pinned: no cards. One unpinned under the operator is
  greyed and cannot be pressed. The heading folds them, and the
  fold is remembered in that browser profile. A pin that arrives or goes waits until the pointer and
  the keyboard focus have left the dock.
- The card is the production page's own (`LiveCard`) in the phone page's compact form: no Reset of the
  graphic, no Edit buttons, no Pin, and no Play or Out, which are in the cue rows. It is unlocked.
- A second press on the same button within 400 ms is ignored. A button the graphic declares destructive
  and the built-in Reset clock take a one second hold, as on the phone page.
- A press starts only with a connection and with the air known. Its age is checked before every attempt,
  and it ends after ten seconds as "Not confirmed. Look at the output." Nothing sends it again; a copy
  already on its way may still land. A figure moves only with the server's answer.
- A press with no answer never stops an Out. A switch of production is refused meanwhile.
- A dock that OBS hides does not take its slowed timers for sleep.

Check: `scripts/phone-presses.test.mjs`; `e2e/configured/dock-cards.spec.ts` with two screens, a double
press, a hold and lost connections, for an own and a connected figure.

### AC-12: Update in the dock

- The dock has no text fields. One place of one height, above the cues, names one on-air cue whose saved
  text differs from what its graphic was last sent, says what would change, and has Update. Others are
  counted there. It keeps its room while empty, so no row moves.
- A cue with something to send goes before one that only differs in what the dock never sends.
- It offers a text once it has not changed for three seconds, since a pause while typing saves. A
  button that has come to mean another cue answers after one second. A goal, plus or minus beside a waiting
  text neither takes the text away nor starts its three seconds again (#5053).
- With nothing to offer it says why (#5054): no changed text, a changed text that still waits its three seconds,
  or that the dock is still checking, or cannot see, what is on air. After that every text waits its three seconds again, since
  the dock may not have read yet what it missed.
- The press sends the texts the place showed and nothing else of the cue. A figure that a live button moves
  is never sent, since that could take back a goal whose save has not arrived. Where only a figure differs, or
  another place, size or style is asked for, the place points to the production page. A graphic placed by its
  own box is fitted again to the new text.
- It waits its turn behind the graphic's earlier presses. As it leaves, the cue must still be on air and the
  saved texts must still be the ones shown; otherwise nothing is sent and the line says so. Text from connected data goes by itself and is never offered. Typed OGraf data stays
  on the production page.
- The limit and the words of AC-11. An Update with no answer never stops an Out.

Check: `scripts/dock-update.test.mjs`; `scripts/graphic-verbs.test.mjs` for the press; `e2e/configured/dock-cards.spec.ts` (saved elsewhere, a changed
figure, a lost connection); `e2e/live-dock-layout.spec.ts` for the place at every width.

### AC-13: The dock says when presses arrive late (#4981)

- While an output is not on the live channel, it reads presses every 30 seconds. The dock's line about the
  outputs then says "Commands slow" in amber, the production page's words, unless a scene link has another
  fault of its own ("Not ready: Scorebug", "Not answering"). A scene not made ready yet is none: its own
  block says it.
- One source with the production page (`describeOutputHealth`, `late`). An output that only misses the fast
  road is not late.
- The line keeps its room while it is empty, so no button moves. Nothing is disabled or sent.
- Not said: the dock's own channel is down too. As on the production page, a dock opened some minutes after
  an output closed can still count its last check-in.

Check: `scripts/playout-status.test.mjs`; `e2e/live-dock-layout.spec.ts` at every width;
`e2e/configured/dock-cards.spec.ts` with an output whose channel never opens, on the dock and the phone page.

### AC-14: The dock starts nothing until it knows whether the show is published (#4989)

- A device whose copy of the show is from before its publish asks the server. Until the answer, Take, Out, the
  cards, Update, Ready, the break and the current match are off, and the line about the outputs says "Checking
  show". Switch production stays usable, and nothing is kept to be sent later.
- Not published: the dock works as before, at once. Published: "Opening show" until the record has its
  addresses. After 8 seconds the note line says why, and it is tried again every 10 seconds.
- No answer (a failed read, no network, 8 seconds): the dock opens, says that a Take may stay in it, and asks
  again. Asking again shuts nothing.
- Found published with something up that only that page showed, the dock, the production page and Operate take it
  off and say that it never went on air. A Take, Next or button made before that and sent after it is refused.
  Outs and All out never are.
- Known limit: a dock opened before the show is published on another device learns it with the record, about
  15 seconds later.
- Known limit: a sign-in that takes over 6 seconds reads as signed out until it is done, and a dock that is
  signed out opens as before.

Check: `scripts/live-dock.test.mjs`; `scripts/graphic-verbs.test.mjs`; `e2e/live-dock-layout.spec.ts`;
`e2e/configured/dock-cards.spec.ts` (answer held, answer refused); `e2e/configured/publish-guard.spec.ts`.

## Compatibility

- New optional fields only: a role on the scene-owned pool graphic and a shared mark on the
  folder. A missing field keeps today's behaviour. No saved or published production is
  rewritten in bulk.
- The published scene entry gains the same optional fields. A reader that predates them keeps
  reading id, name and graphics and works as today.
- Packs carry no scene membership and stay that way. An imported graphic has no role until it
  is put in a scene.
- An HTML overlay export made before this keeps starting every scene graphic. One made after
  starts base graphics settled and leaves on-demand graphics off, so an outage fallback does
  not show every on-demand graphic.
- The dock's pick lives on the device. What is on air stays in the existing log, and the
  session's `air` part stays the one owner of live state. Every rule that decides air is in a
  `src/control/` module with its Node test.

## Amended rules of `obs-scenes`

- The join (its "a scene's graphics are taken when they join"): on-demand graphics are not
  joined, and a join into a scene on Program is held. "A graphic already on is not re-taken" is
  REOPENED: the join records a reason for the re-take (Phase 3 notes), so it is unchanged.
- "The dock has no scene-wide Take" becomes: the dock has Ready (AC-8) and no scene-wide Out.
- "The dock follows only Program" becomes AC-3.
- The dock's toggle press becomes a bound press (AC-2).
- "One copy per scene" stays, and a folder marked Shared is the documented alternative.

## Preserved behaviour

- A graphic on air is never swapped, restarted or outed by anything here unless a button that
  said so was pressed.
- A scene link draws settled whether or not OBS shows it, and never falls back to the whole
  production.
- The server's stale-press refusal, Stop sending, and All out's handling of scene graphics.
- The copy refusals and the own-picture-graphic exception.
- Existing scene links, `#/dock/<id>` links and Companion keys keep working with no change in
  OBS.
- Nothing new appears for a production that has OBS scenes off.
- The full playout page still works as an OBS dock.

## Non-goals

- Live Production Mode, automatic updates and the derived "live now" status (O1).
- Reading or switching OBS scenes, or creating OBS sources, through obs-websocket or the Bridge.
- OBS video in the multiview.
- Control from the multiview tab, and sharing it without sign-in.
- Moving a graphic into a shared collection (D5), and staged changes (R1 option b).
- Entrance animations on a cut to Program.

## Phases

Each phase ships only controls whose targets exist, and leaves the product complete.

1. **Dock basics**: AC-1, AC-2, AC-3, AC-4, and AC-10's phase 1 part.
2. **Multiview**: AC-5, AC-6, and AC-10's multiview link. The cost limit is measured first.
3. **Shared collections and Ready**: AC-7 and AC-8, with their dock blocks and cards, and the
   Compatibility section.
4. **Permanent dock link**: AC-9.

`docs/OBS_SCENES.md` is updated in the phase that changes what it describes.

## Unverified

- Whether the automatic-publish switches are on in production.
- Real OBS behaviour for Studio Mode events and a browser profile restart. Add Existing, Ready and a
  cut during the confirm passed on real OBS on 2026-12-10 (Phase 3 notes).
- The #3369 keyboard case on real OBS: the cut has to come from outside OBS's own hotkeys (#3383).
- Phase 3's offline checks on this machine are done (main at `1ee8de3d4`, job queue, 2026-12-11).
  `e2e/live-dock-layout.spec.ts` passed (3 of 3, 2026-12-10). `e2e/exports.spec.ts -g settled`
  passed (j-5563, 1 of 1). Both browser mutations were caught, each reverted after its run:
  - Without the capture-phase `keydown` listener in `useOperatorHere.ts` (j-5568), the AC-3 test
    fails at `e2e/live-dock-layout.spec.ts:228`: after the key, the dock's `data-here` stays
    `false` where `true` is expected, so the focused block would not be held through the cut.
  - Without the effect in `LiveDock.tsx` that drops a void Ready arm (j-5569), the AC-7, AC-8 test
    fails at `e2e/live-dock-layout.spec.ts:350`: back on Program with the same list, Desk's Ready
    reads `data-armed="true"` where `false` is expected, so the voided confirm would send on one
    press.
- The multiview's cost on a real operator machine: the measurement is a CI runner's (Phase 2 notes).

## Phase notes

### Phase 1: Dock basics (built)

Where each part lives:

- **Bound press (AC-2).** `src/control/dockPress.ts` holds each cue's press state (sending, landed,
  refused, not confirmed) and judges a press against the air it was drawn from: a Take of a cue on
  air and an Out of a cue off air are refused before anything is sent. `graphicVerbs.press(cue,
  action)` is the one send; the dock no longer runs Companion's `take-cue` toggle. Tests:
  `scripts/dock-press.test.mjs`, `scripts/graphic-verbs.test.mjs`.
- **Not confirmed** is bounded at 30 s (`UNCONFIRMED_MS`). It clears when the air marker moves, which
  happens when the command's row is heard by its id (`heardOwn`). After 30 s it reads refused,
  says the command was not heard, and offers the action again with "Check the output before you
  press again". Stop sending stays where it was. This bound is a decision of this phase, not of the
  spec.
- **Cross-scene refusal (AC-2).** `src/control/sceneLayers.ts`, applied in the one sender
  (`graphicVerbs.ts` `takeSent`), so the rundown, a folder, Companion, the dock and a scene join all
  meet it. The rundown's shared-layer badge names the clash (`CueRundown` `sceneClash`). Phase 3:
  a join into a scene can now be refused by it; the join's tests should say so.
- **Blocks (AC-3).** `dockBlocks` in `src/control/liveDock.ts`, tested in
  `scripts/live-dock.test.mjs`. The dock renders every block in rundown order in one container and
  places it with CSS `order`, so a cut never remounts a block or moves focus.
- **Holding still (AC-3, #3365).** The real OBS test found that `order` alone was not enough: a cut
  still moved another cue's button under a resting pointer, and folded the block holding the
  focused button, so focus fell to the page body. Now, while the pointer is over the dock or a
  control in it has keyboard focus (`:focus-visible`, with the window focused; a mouse-clicked
  button does not count, or the dock would hold until the next click elsewhere), the dock draws its
  blocks in the order and folding it last drew; only the marks follow OBS. A folded block whose
  scene went to Program opens by its name. The latest positions show once both have left. The rule
  is `holdOrder` / `holdBlocks` in `src/control/liveDock.ts` and the hook
  `src/components/home/useOperatorHere.ts`; **phase 2's multiview cards should use both if they
  reorder.** With the hold, a press held through a cut lands on the cue it started on, so no press
  is dropped by a cut and the row needs no "dropped" message: the remaining way to lose a press is
  dragging off the button before release, which is a button's ordinary cancel.
- **OBS position reaches the dock at once (AC-3, #3364).** The real OBS test saw a plain cut
  (Studio Mode off) reach the dock and the Playout panel about 10 s late, reading Preview on the
  way. Cause: every Presence call of a page passes one gate (`src/control/presenceGate.ts`), one
  call per 10 s. On a plain cut OBS sends `visible`, then `active`: the first went out at once
  ("Preview"), the second waited out the 10 s; a link cut away from soon after its last report
  waited too. Now a scene link's OBS events are `createObsReport` in `src/output/sceneScope.ts`:
  a position change is an urgent request that skips the spacing but keeps the gate's three calls
  in any 30 s, and a lone `visible` waits `OBS_BURST_MS` (150 ms) for the `active` that follows it,
  so a cut is one report, Program. The walk-through's scene names go in their ordinary turn.
  Tests: `scripts/obs-scenes.test.mjs` drives OBS's own order on a plain cut and a fade through
  the real gate; `scripts/presence-gate.test.mjs`. Limit: a link cut to or from more than three
  times in 30 s reports its newest position when the window allows. The panel's wrong walk-through
  tick in the same report (Desk "seen" in "Gameplay") was not explained by the code: the link counts
  another scene name only if it stays on program 5 s after OBS names it, or if OBS names its own
  scene more than 1 s after activating it. Re-test it in real OBS with the fix.
- **Disabled Take (AC-2, AC-4, #3366).** A Take disabled on an on-air cue kept the orange primary
  face. A disabled dock button, Take or Out, is now the plain button at the disabled opacity, with
  no hover; `e2e/live-dock-layout.spec.ts` compares their computed faces.
- **The whole name in OBS (AC-1, #3367).** OBS's browser dock shows no native `title` tooltip.
  A shortened name is now focusable and the dock draws the whole name in a box under it, over the
  dock, on hover and keyboard focus; the header stays one line and nothing below moves. The
  `title` attribute stays for ordinary browsers. Checked in `e2e/live-dock-layout.spec.ts`.
- **No deadline line without a countdown.** The dock said "Break deadline: no countdown start time
  is bound to data." in a production with no countdown, two lines of a 300 px dock. It now shows
  only when a graphic has a countdown start time (`hasCountdownStart` in `src/control/liveDock.ts`),
  and since 28 December 2026 it says where to bind the time instead.
- **A refused switch whose reason is over (AC-9).** "Cannot switch now" stayed until Cancel, also when
  a switch was allowed again. The refusal is now read at every draw: once it is over the line says "You
  can switch now." and the button opens the list. The line never closes by itself or changes height,
  because the cue rows are under it (K5).
- **A very narrow dock (AC-4).** OBS 32.2.2 first docks a new browser dock at about 80 px, where every
  cue name had no width. Under 240 px the name has its own row, and the state and the Ready line have a
  fixed height, so no press moves a row; under 150 px Take stands over Out.
- **Header (AC-1)** reads the team from the same team list the page header uses; a team production
  shows "Team" until the list arrives, never "Personal".
- **Playout panel (AC-10).** With OBS scenes on and at least one scene, each scene row has Copy link
  and a Live dock row copies the dock's address; the Browser source row is not shown. The whole
  production's link and template file are in Playout settings, in the OBS scenes section. Phase 2
  adds the multiview link to the panel beside these rows.

Checks, and where they depart from the spec's wording:

- AC-1: the offline production is `e2e/playout-folders.spec.ts`; personal before and after the
  first publish, with a shortened name's tooltip, is `e2e/configured/panel-lease.spec.ts`; a team
  production opened cold is `e2e/configured/teams.spec.ts`. Not `e2e/output-scene-link.spec.ts`:
  that file stands in a backend for `/output` only, and a team or published header needs a signed-in
  app page on a real backend.
- AC-2: the race, the lost answer and first paint are `e2e/configured/panel-lease.spec.ts`; first
  paint offline is `e2e/playout-folders.spec.ts` (shared measure `e2e/_dock.ts`). A Take pressed on
  a stale screen cannot be made in one browser page (React ignores a click on a button it drew
  disabled), so that case is the Node test and the race.
- AC-3: real scene links with driven OBS events are `e2e/configured/live-ready.spec.ts`; the cut
  under a resting pointer, through a held press and under keyboard focus, with the real fold, is
  `e2e/live-dock-layout.spec.ts`.
- AC-4: `e2e/live-dock-layout.spec.ts` mounts the real dock through
  `src/components/home/liveDockHarness.tsx`, a test-only module.
- AC-10: `e2e/publish-output-setup.spec.ts`.

The configured specs run only in CI.

### Phase 2: Multiview (built)

Where each part lives:

- **Rules (AC-5).** `src/control/multiview.ts`: which monitors show (`multiviewMode`), the cards
  (`multiviewCards`), their words (`cardWords`, `onWords`) and which card a command reaches
  (`routeItems`). Test: `scripts/multiview.test.mjs`. The session's `air` part stays the one owner
  of what is on air: the cards are fed the same items as PROGRAM through `foldProgram`.
- **Cards.** `src/components/home/Multiview.tsx`. Each card is a `PayloadStage` with `settled`
  over the payload scoped to its graphics (`scopePayload`), so it draws as the scene's link does.
  `PlayoutMonitors` draws it in PROGRAM's place; PROGRAM's air chip, Stop sending, stale tag,
  server badge and the outputs' word on imported packages move to its header and foot, and the
  clip's still to the Program card.
- **Published scope on the page.** The page keeps the published scenes from its resolve and its
  own publishes (`publishedScenes`). A teammate's publish reaches these cards only at the next
  resolve (a reload). Program card ownership follows the SAVED scenes, so a graphic saved into a
  scene and not yet published is drawn on no card and counted as waiting.
- **Order.** The cards keep rundown order and never move on a cut, so the Live dock's CSS `order`
  rule is not needed. If phase 3 reorders them, it applies.
- **Out of view.** A card's stage exists only while the card is in view (IntersectionObserver).
  A new stage asks the host to rebuild its graphics from air (`restoreItems`, which snaps to a
  reported pose rather than replaying an entrance; with no output's report yet it plays the
  entrance, as PROGRAM's rebuild does). A pose reported before a command that reached no card's
  stage is not used (`deliverItems`, `poseClock`): a graphic taken while its card was out of view
  came back drawn out. A command a stage took marks nothing, since a renderer reports only a pose
  that changed (an Update that moves nothing would otherwise lose a good pose). On a
  published page a card waits for the boot's own rebuild, so no card is rebuilt twice.
- **The tab (AC-6).** `src/components/home/MultiviewPage.tsx` at `#/multiview/<id>`. It draws the
  published payload from the resolve, not the local show. It follows on the session wire with
  `watchOnly` (`src/control/sessionWire.ts`: no hand-over ping, no timed-cue arm wire; test "A
  WATCHER" in `scripts/session-wire.test.mjs`) and hears Presence without an entry
  (`joinLivePresence` with no `entry`, `useLivePresence(..., listenOnly)`). It binds no keys, holds
  no panel or Companion lease and has no publish path. Signed out it shows the sign-in prompt;
  an account that cannot open the production gets "You cannot open this production."; an
  unpublished production "Publish this production to watch it here.", and one the server says is
  not published (a null resolve, the wire's `unresolved`) "This production has no published output
  yet."
- **Links (AC-10).** The Playout panel's Multiview row (Open, Copy) under the Live dock row, and a
  Multiview block in Playout settings' OBS scenes section (`multiviewLink`).
- **Cost switch.** `MEASURE_GRID_OFF` in `ProductionPage.tsx`, read only in a dev or e2e build from
  the tab's session storage, draws PROGRAM where the multiview would be, for the measurement.

The cost limit (measured before landing, `e2e/instruments/multiview-cost.ts` through
`hosted-latency.yml` with `spec`, six shards each with its own local stack behind a 200 ms proxy):

Hosted-latency run 48392635300: six shards, each its own CI runner, 24 Takes per half each, so 144
per half pooled. Pooled p95s are over all 144 readings.

| Reading | Grid | Grid closed |
| --- | --- | --- |
| Press to output, median / p95 | 468 / 604 ms | 475 / 624 ms |
| Main-thread tasks over 200 ms during a Take | 2 of 144 (206, 234 ms) | 2 of 144 (202, 208 ms) |
| Longest task during a Take, p95 | 177 ms | 186 ms |

A card shows the change: from this page's own press median 92 ms, p95 155 ms, slowest 817 ms (one
reading of 144, on the slowest runner; the next is 276 ms); from the broadcast frame reaching the
page at most 2 ms; from a second page's press, which includes the round trip through the 200 ms
proxy, median 439 ms and p95 573 ms.

Verdict, and a departure from the wording: press to output passes (pooled, the grid is 19 ms
better at p95; per shard the difference ran from 20 ms better to 62 ms worse, which is the noise
between halves). The other two lines were each crossed by single readings: the long tasks at the
same rate with the grid closed, so the runner makes them and the grid does not; the slow card once
in 144. Read as the multiview's cost against the same show with the grid closed, the limit is met,
so the full multiview ships and D9 does not. Read literally, "no task over 200 ms" and "within
500 ms" each failed once or twice, which would ship D9. The owner can choose D9 on that reading.

Checks, and where they depart from the spec's wording:

- AC-5: the offline journey in `e2e/playout-folders.spec.ts` (modes, the no-scene line, cards and
  their order, Not published, the Program card, one play per Take, selection, a card out of view
  holding no frames and rebuilt without an entrance, and a graphic taken while its card was out of
  view drawn up when it comes back, which failed before `poseClock`); the published card, its exact scene link and
  one play per Take on both roads in `e2e/configured/multiview-tab.spec.ts` (counted from before the
  Take, since a card's rebuild at open may count one). Not covered by a
  spec: a running clock not restarting when the page renders (the scoped payload is memoized on
  the payload and the card's graphics), and the cards' dimming on a lost connection, which reads
  the same `stale` input PROGRAM's check in `e2e/production-controls.spec.ts` covers.
- AC-6: `e2e/configured/multiview-tab.spec.ts`. The allowed user is the same account in a second
  tab; another account is the denied one. The tab's writes are recorded at the network (every
  writing RPC, every other write to the database, an edge function or the control, data and
  publish APIs) and its Presence tracks on its Realtime socket; the operator page's own Take and
  entry are the positive controls. Mutation: the tab started as a playout page (`watchOnly` off)
  fails it at the tab's writes (hosted-latency run 48393207814).
- AC-10: `e2e/publish-output-setup.spec.ts`. The tab it opens has none of that spec's stand-in
  backend, so there it only shows the production's name; the tab's content is the configured spec.

For phase 3:

- "Not ready" (AC-8) belongs on `MultiviewCard` and in `cardWords`. Ready needs the published
  version anyway: read the published scenes again when the readiness view's known version moves,
  which also fixes the teammate's publish above.
- A graphic in several scenes (AC-7) is drawn on every card that holds it: `routeItems` already
  sends a command to each.
- The cards' Program and Preview words read the same scene-link reports as the dock and the
  Playout panel, so the #3364 fix in the report (`createObsReport`, above) reaches them too; the
  multiview has no timing of its own. Re-test a plain cut on the cards in real OBS with the fix.
- The cards neither reorder nor fold on OBS positions. If phase 3 makes them, they take the dock's
  rule from #3365 (`holdOrder` / `holdBlocks` and `useOperatorHere`, above), and test a resting
  pointer and keyboard focus on a real reorder and fold.
- Nothing a reader must see on the tab is in a `title` alone: OBS's browser docks show no tooltips
  (#3367). A card's name stays on one line, shortened when long, and a shortened name draws its
  whole text over the card on hover and keyboard focus, as the Live dock's title does (#3379: a
  wrapped name, with Copy link and the Shared words beside it, pushed the name off the card).
- The cards take the space there is (#3379, `fitGrid` in `src/control/multiview.ts`): the column
  count that gives the widest card whose rows all fit the height, measured in `Multiview.tsx`. On
  the playout page the space is PROGRAM's place, so twelve scenes there scroll at the readable
  minimum; the tab has the window. Copy link, the Shared words and the load state sit under the
  picture.
- A new hook on `SessionWirePage` must be added to `MultiviewPage` too, as a no-op unless the tab
  needs it, and must not write.
- A first publish takes every scene graphic (the join above, `sceneJoin.ts`): 60 graphics took
  about 25 s on the hosted stack. A configured spec that publishes a production with scenes waits
  for that before it checks what is on, as `multiview-tab.spec.ts` and the cost instrument do.
- Once, the tab's resolve answered and the tab stayed on "Reading what is on air…" in both
  attempts of one run (hosted-latency run 48375805600), with the tab opening as the publish's join
  was sent. It has not come back in 10 attempts since, two with the sign-in check delayed. If it
  does, the debug lines of commit e34fd45a6 (the wire's start, stop and answer on the tab) are the
  place to start. A null answer was one way to get there and now shows "This production has no
  published output yet." instead; if that text is what a recurrence shows, the resolve ran before
  the publish was readable.

### Phase 3: Shared collections and Ready (built)

Where each part lives:

- **The fields.** `ShowFolder.obsShared` (the Shared mark) and `SavedGraphic.sceneRole`, stored
  only as `'on-demand'` (missing is base), both optional and additive, so no version moves. The
  writers are `setFolderObsShared` (refused on a folder that is not a scene) and
  `setGraphicSceneRole` in `src/model/shows.ts`; the role is read only through `sceneRoleOf`.
  The published scene entry (`ObsScene`) gains `shared` and `onDemand` (graphic names), written by
  `obsScenesOf` only when present; `readObsScenes` (moved from `hostedControl.ts` to
  `src/model/obsScenes.ts`, so Node can test it) keeps them and still reads an entry without them.
  Packs carry neither field. Test: `scripts/obs-scene-roles.test.mjs` (the mark, the role, an old
  record, an old reader of a new entry, a team merge, and old per-scene copies untouched).
- **The join.** `src/control/sceneJoin.ts`: an on-demand graphic is skipped; a scene whose link
  reports Program at send time (`sceneOnProgram`) is held with `HELD_ON_PROGRAM` and left to Ready.
  Both are read at send time. Test: three cases added to `scripts/scene-join.test.mjs`. A held join
  is kept (`HeldJoin`, in the session's `held` part, written only by the join) with its graphic's
  air mark, and that scene's Ready offers a re-Take of it (`ReadyStep.retake`) while the mark
  holds: a graphic already on air elsewhere is not in the scene link yet, and Ready would otherwise
  read the scene as ready. Any Take or Out of it moves the mark and ends the hold. The held joins
  live on this page only: the multiview tab and a reloaded page do not know them.
- **Ready's rules.** `src/control/sceneReady.ts`: the difference (`readyDiff`, Takes first),
  its words, when a confirm is needed (`readyNeedsConfirm`: published and not Preview or Hidden),
  the confirm's key (scene, list, position and each graphic's air mark `airMark`, so a Take or Out
  by anyone voids it), the press (`readyPress`), which graphics Ready acts on (`readyGraphics`:
  those the scene's published entry carries, since a link draws only those), and the send
  (`sendReady`: one command after another, each reporting, none retried). Every scene's view is
  built in one place (`sceneReadyViews`, used by the page, the dock harness and the multiview tab),
  and the press is `sendSceneReady`: it builds the view again from the air part as it is now, sends
  nothing if the key moved, and presses the join's cue for a Take (`sceneCuesOf`) and the cue on air
  for an Out. Test: `scripts/scene-ready.test.mjs`. The session's `air` part stays the one owner of
  live state. The page only wires it: each step goes through `pressDockCue`, the same dock press
  (`dockPresses` and `verbs.press`) as the dock's own Take and Out, so it takes the same refusals.
- **Rows, dock and multiview.** `obsSceneRows.ts`: a shared scene loaded by more than one source
  reads "<least ready state> · N instances reporting" instead of Loaded twice. `liveDock.ts`
  `dockBlocks`: shared blocks first, in rundown order, never folded. `LiveDock.tsx`: the Ready line
  (`dock-ready`, with `data-ready`, `data-confirm`, `data-armed`) and the shared lines.
  `multiview.ts`: `MultiviewCard` gains `shared`, `seen`, `instances` and `notReady`, and
  `cardWords` leads with "Not ready (Take 1, Out 1)"; the tab (`MultiviewPage.tsx`) works the same
  difference out from the published scenes.
- **The rundown.** The folder's ⋯ menu has "Shared collection" (`FolderRow.tsx`); a graphic cue in
  a scene has "On demand in its scene" (`CueRundown.tsx`).
- **The export.** `showExport.ts` passes `settled: 'off'` for an on-demand graphic, and
  `htmlOverlay.ts` `settledAutoplayScript(…, startOff)` fills its fields without playing it; its
  control panel's Take brings it on settled. The README marks those files.
- **#3369.** `useOperatorHere.ts` listens for `keydown` in the capture phase and re-reads after
  the key, as it does after `focusout`: a click leaves a control focused but not `:focus-visible`,
  and a key press then makes it so, so the hold must start there.

Checks, and where they depart from the spec's wording:

- Node: the tests above. Each new rule was broken on purpose and its test failed: the on-demand
  skip, the held join, the confirm on Program, the key's position and its air marks, the on-demand
  Outs, a retried or stopped `sendReady`, the shared row, shared blocks first, the Not ready words,
  and the published `shared` flag.
- Offline browser: `e2e/live-dock-layout.spec.ts` gains the #3369 tail of the AC-3 test (click,
  pointer leaves, key, cut: the focused block stays) and a test of shared and Ready blocks in the
  harness (`liveDockHarness.tsx`): the shared block first and open, one press on a hidden scene,
  a confirm on Program and at an unknown position, the confirm voided by a cut and by an air
  change, a failed command not retried, and the hold rule with the pointer on Ready.
  `e2e/exports.spec.ts`'s settled case gains an on-demand file that stays off under OBS's events
  and comes on settled at `play()`, and the show export's files and README.
- Configured: `e2e/configured/live-ready.spec.ts` gains two tests. The shared one drives one and
  two instances of a shared link with OBS events. The Ready one counts `data-plays` and the new
  `data-stops` (`src/output/main.ts`) on both scene links and the whole-production link. Two
  departures: a failed command is a refused send (a 400 from the send RPC), and the network drop
  (every send aborted for 6 s) asserts that the press airs at most once and that the scene then
  reads what is left, since the sender's own resend of the same command may land it once the
  network is back; that resend is the transport's, with one command id, not a Ready retry. All out
  is counted on a graphic in no scene, since it leaves scene graphics alone.
- Not covered by a spec: the multiview tab's Not ready (the same `readyDiff`, fed the published
  scenes); a held join's note on a real first publish into a scene on Program.

The reopened rule: "a graphic already on is left as it is" is not built. `sceneJoin.ts` re-takes a
graphic that is up, for a recorded reason (its header and `scripts/scene-join.test.mjs`): the
graphic may be up in another link only (moved from another scene, or taken by hand outside any
scene), and a scene link draws a re-Take settled, so the join is what brings it into the new
scene's link. Skipping it would leave that scene without the graphic. Decide whether the rule should
instead read "already on in this scene's link", which needs the link's own report per graphic.

For phase 4:

- The dock's Ready and shared lines are inside each block; the permanent link's production switch
  must reset `arm` and `readying` in `LiveDock.tsx` with the rest of the dock's state.
- The page's published scenes are still read at the resolve and at its own publish only. Ready
  therefore acts on the scenes as this page last read them: after a teammate's publish it can miss
  a graphic that publish added until the page reloads; it never sends to a graphic the link does
  not carry. Reading the published scenes again when a link reports a newer version would close it.
- The page reads roles from the saved record, so a role change counts in its Ready at once; the
  multiview tab has no saved record and reads the published roles, so the two differ until the next
  publish.
- Real OBS walk, 2026-12-10 (OBS 33.0.1, a test profile and collection, a published
  test production with two scene folders, deployed build `feeed7e`, so phase 4's bare `#/dock` link):
  1. Add Existing with a shared link: **pass**. One Scores source in two OBS scenes gave one dock
     block, listed first, never folded, with "Seen on Program in: Desk (history)", and one multiview
     card reading "Shared · 2 instances reporting". The second instance was a browser tab on the same
     link: a second OBS instance started with `--multi` on the same settings folder runs no browser
     sources (its browser cache is locked by the first), so two OBS instances on one machine need
     separate settings folders. The Playout panel row was not read.
  2. Ready on a hidden scene: **pass**. One press sent one Take (update, play, cue in the command
     log); the dock and the multiview card stopped saying Not ready.
  3. Ready on a scene on Program: **pass**. The first press showed "Confirm Take 1" and sent nothing;
     the second sent one Take.
  4. A cut during the confirm: **pass**. The confirm was voided, nothing was sent, and the new list
     ("Ready: Take 1", no confirm on Preview) showed. It took about 25 s: the Scores link had used its
     three reports in 30 s on the cuts just before.
  5. #3369: **not verified**. With focus held on a dock header and no cut, the block held. OBS
     hotkeys do not fire while a dock has keyboard focus (the dock's browser keeps the key), so the
     cut must come from elsewhere (obs-websocket, Companion, another machine); the owner's run with
     an obs-websocket cut was inconclusive. Repeat it with a cut that leaves focus in the dock (#3383).
- Found on the walk: the dock does not follow a rundown edit made in another window (a Shared mark
  showed only after the dock reloaded), and once kept showing a cue On after its own Out was sent
  (#3377); the dock header said "All 2 scenes ready" while a scene read Not ready (#3378); the
  multiview card's Copy link covers the scene name, and with "Shared · 2 instances reporting" the
  header wraps and the name is gone, the cards are small and do not grow when there are few, and
  the Playout panel's multiview Open and Copy are not aligned (#3379); the multiview shows a new
  graphic only after a publish (#3380); the rundown's preview of a cue in a scene folder shows that
  graphic only, and Space does not preview a folder (#3381); + Add cannot make a folder until
  graphics exist (#3382).

### Phase 4: Permanent dock link (built)

Where each part lives:

- **Rules (AC-9, R2).** `src/control/dockPick.ts`: the pick's storage key and its text
  (`DOCK_PICK_KEY`, named per account with `model/accountScope.ts` `accountKey`, so it is
  `spx-gfx-dock-pick@<account>`; `readDockPick` also refuses a record naming another account), what a
  pick resolves to (`resolveDockPick`: open, reading, or gone as deleted, unpublished, revoked or
  unavailable), the line naming it (`goneWords`), the links reporting (`reportingLinks`: a scene link
  at its reported position, any other link at an unknown one), the refusal (`switchRefusal`), the
  question (`switchQuestion`) and whether a dock press is still unsettled (`pressesUnsettled`). Test:
  `scripts/dock-pick.test.mjs`. The session's `air` part stays the one owner of live state: nothing
  here reads or writes air, and the pick holds only a production id, its name and its team.
- **Bare `#/dock`.** `src/app/router.ts` gives `{ view: 'dock', id: null }`; `src/App.tsx` mounts
  `src/components/home/DockHome.tsx` with a backend, and keeps the productions list in an offline
  build, which has no account. `DockHome` shows `SignInPrompt` signed out (in place of the dock, no
  app gate) and is keyed by account, so another account starts from its own pick and the page of the
  account before ends with its session. Its list is `hostedControl.ts` `publishedProductions` (the
  `control_shows` rows the account may read: own and team, no migration). A team pick reads
  revoked access and "held" from the team fetch (`useTeamState`: teams and heads); a personal pick
  asks `productionWhenSynced`. It is the only writer of the pick.
- **The switch.** `LiveDock.tsx` `SwitchRow` (shown only with a `switcher`, so `#/dock/<id>` has
  none): Switch production, then the refusal or the list, one question, and Switch. The page builds
  the switcher in its `dock` branch (`ProductionPage.tsx`): the facts are this page's sends (the
  still-sending count, sends and owed sends, unsent presses, folders sending, All out clearing, dock
  marks), air read (`liveRecovered`, the log's channel subscribed, online, no resolve waiting) and
  Presence joined, with the links from its Presence peers; they are read again at the confirm, the
  live stores directly. The host then unmounts the page (React state `leaving`), waits one task for
  the session's deferred dispose and for `panelRelay.ts` `panelReleasesSettled` (every lease release
  this document sent, answered, at most 3 s), stores the new pick and mounts the next page. A new
  page is a new `LiveDock`, so `arm`, `readying`, the open blocks and the session's `held` joins all
  belong to the old production and go with it (the phase 3 note).
- **No links reporting.** `LiveDock` `noLinks` (published, Presence joined, no output entry): the
  line replaces the health line and the "OBS position unknown" line.
- **The copied link.** The Playout panel's Live dock row and Playout settings now copy the permanent
  link (`ObsScenesSettings.tsx` `dockLink()`), since that is the one OBS should keep. A departure
  from the spec's wording, which does not say which link the row copies: D7 keeps `#/dock/<id>`
  working, and O3 asks for one link. Revert: give `dockLink` the production id again.

Readings, departures and limits:

- R2's "a link reports an unknown position" covers every output link with no scene report: the whole
  production's link, CasparCG, vMix. Only a scene link reports where OBS has it, so with any other
  link loaded the switch is refused until it is closed. A link that is not reporting at all does not
  block. Lost Presence refuses too: the links cannot be read.
- The resolution runs when the dock opens and at a switch. Once a pick is open, a fresh list (the
  one Switch production reads) closes nothing: a pick unpublished while its dock is open shows on the
  next open, and until then the page reads it as the production page does. A pick whose record
  leaves this account while open (deleted, or its team left) is different: the production page
  would only say "not found", so it tells the dock (`DockSwitchHost.lost`), which reads the list
  again and names the pick as lost with the list (found by the Codex review of PR #3376).
  A record that never arrived since the page opened is not called deleted (#4774): the server lists
  the production, so it stays in the list and picking it again asks once more. Only a record that
  was open here, or that this library knows as deleted and that has no team, is left out.
- A production that the account's published list no longer holds (deleted on another device, or
  swept, while the dock was open) can be left once nothing is pending: its air and Presence cannot
  be read any more, and nothing can be sent through it, so refusing would only hold the operator in
  it until a reload. Every press of Switch production reads the list again, so the next press knows.
- A list that could not be read (OBS started before the network) is read again every 5 s and when
  the browser comes back online, so a stored pick opens with no press inside OBS.
- Ready still reads published scenes only at the resolve and at this page's own publish (phase 3
  note). A switch mounts a fresh page, so the next production's scenes are read at its resolve; the
  reading was not widened.
- The reopened join rule ("already on in this scene's link") is not decided here.

Checks:

- Node: `scripts/dock-pick.test.mjs` (the pick per account, another account, deleted, unpublished,
  revoked, unreadable teams, the links, every refusal and its order, a production no longer
  published, the question). Each rule was broken on purpose (16 mutations) and the test failed
  every time.
- Offline browser: `e2e/live-dock-layout.spec.ts` "AC-9" over the harness: refused with the reason,
  the list without this production, the question with what stays on, a refusal read again at the
  confirm, the switch, every control inside the 300 px column, and "No links reporting" in place of
  the health and position lines. `e2e/publish-output-setup.spec.ts` and `e2e/playout-folders.spec.ts`
  assert the copied permanent link; the first also walks the bare link over its stand-in backend (the
  list, the pick, a reopen whose list read fails and then opens the pick by itself).
- Configured: `e2e/configured/panel-lease.spec.ts`, the fifth test, in a browser profile of its own:
  signed out, the list (own and team, not the unpublished one), a profile restart, "No links
  reporting", refusals for a pending send, lost Presence, a scene link at an unknown position and on
  Program; the switch with its question, no command in either production's log, nothing sent by the
  dock, A's lease release answered before B's page asks anything, and Companion taken back by the
  production page; an account change (the teammate's own list); revoked team access; back to the
  first account's pick (revoked access is now walked with the dock open and no reload, after the
  Codex finding above); an unpublish, which leaves the open page open through a fresh list, lets
  the dock switch away, and is named on the next open. Hosted-latency run 48581739880 passed it on
  all six shards in the first attempt. Two mutation runs failed it where meant: a switch that does
  not wait for the lease release (run 48586001378, "A's lease release was answered") and an open
  pick closed by a fresh list (run 48586269409, the unpublish step). Run 48599632333, on
  the head with the record-gone fix, passed it on all six shards in the first attempt.
- The journey changes account in the OBS profile with the app's own Sign out at a local scope. The
  app's Sign out ends the account's session on every device (Supabase's default), so in a real OBS
  profile signing out of the dock also signs the same account out of the operator's other screens.
  Not changed here; reported to the owner.
- The fourth test of the same file (the dock's bound press race, phase 1) fails at hosted latency on
  `main` too (run 48556374255): issue #3374. This phase does not change it.
- Phase 3's AC-3 test in `e2e/live-dock-layout.spec.ts` failed once in the merge queue (run
  48603072728, "the focused block did not move"): the dock judges a key press a tick after its
  keydown, and the test's cut could land first. Stretching that tick to 150 ms reproduced it
  every time. The dock now states `data-here` on its root and the test waits for it before the cut;
  with the stretched tick it passed 6 of 6. Mutations: a key press ignored fails the wait, and a
  dock that never holds its blocks fails the pointer step.
- Owner checks in real OBS, unverified here: the pick kept over an OBS restart in OBS's own browser
  profile, an account change in the dock, a switch between two productions with the dock open, and a
  Companion handover on that switch.
