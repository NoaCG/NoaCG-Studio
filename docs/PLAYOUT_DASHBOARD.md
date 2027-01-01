# The playout dashboard: one operator surface, two deployments

Binding design contract for the surface an operator drives a production from. Owner-specified
2026-08-05 against desktop and phone reference designs (those mockup PNGs were planning
artefacts and are no longer in the repository), and the four INTERACTIVE blueprints in §8a. Two surfaces render it and **must not diverge**:

| Deployment | Code | Wire |
|---|---|---|
| In-app production page | `src/components/home/ProductionPage.tsx` | local (preview) + hosted log (air) |
| Exported controller | `src/control/productionControllerHtml.ts` | the bundled local relay |

**One deliberate difference, ruled 2026-09-15** (`docs/CONTROL_PANEL_ANY_GRAPHIC.md` §6f): the
production control profile's ARRANGE renders on both. Shared production data stays on the
production page; the exported controller carries no tree. (The profile's COMBINE half, which
rendered on the production page and the hosted control page (retired 2026-11) only, was removed on 2026-10-02; see
§7d.)

Before this contract they were three different products: the exported one had PREVIEW/PROGRAM
monitors and a blue accent, the hosted one (the hosted control page, retired 2026-11) had no monitors at all and stacked one tall card per
graphic, the in-app one had a single preview and reordered layers with arrows. A student who
learned one could not operate another.

## 1. What the operator is doing (the 90% case)

**Choose a cue → look at it on PREVIEW → it is right → TAKE.** That is the job. Everything on
the surface serves it.

- **Selecting a cue in the rundown puts it on PREVIEW.** No separate "load" step: selection IS
  the preview gesture. Nothing about that touches air.
- **PREVIEW is a check of the graphic you are about to air**, not a viewport onto "the next
  item". It answers one question: is this the right graphic with the right words?
- **TAKE airs what is on preview.** It is the loudest control on the page and the only red one.
- Going straight to air is allowed (take without looking) — the gate is a courtesy, not a lock.
- Replacing a live graphic with a new one is the same gesture, which is why a rundown row can
  read ON AIR while another reads PVW.
- **ON AIR only when it is** (docs/work-specs/studio-day-playout D16). A production that is not
  started keeps every verb, but a graphic's Take then plays on this page only: its row reads `UP`
  with a red dashed border and no fill (#4552; blue in a practice run, grey when it is up in an OBS
  scene that is not on program or not confirmed on an OGraf server), the line under the verbs says "up, not live", and the program
  monitor reads PROGRAM · NOT PUBLISHED. A server cue plays through NoaCG Bridge either way and reads
  ON AIR in red. In the rundown, a solid red row means on air and nothing else does (#4542): the
  cue's own colour gives way to it, and a collapsed folder's header follows the same rule.
- **One cursor in the rundown** (#4542). Only the selected row wears the light ring, outside its
  border, so it stacks with the red. Keyboard focus on a row follows the selection, so Enter and
  SPACE never mean two rows, and the rows are one stop for Tab.

## 1b. A click answers in under 40 ms (long-term goal, Mirko 2026-12-30)

**Everything on the playout page answers a click in under 40 ms**, from the release of the button to
the next picture, on an ordinary computer. It is reached in small steps, each measured before and
after, and never at the cost of the order or reliability of Take, Out, Update and Next. What the
picture shows must be true: a busy state may say "Publishing", nothing may say done before it is.

- **Measure:** `e2e/configured/measure/clicks.measure.ts` (its header has the command), on a production
  build with nothing else running. Compare with the build before the change on the same machine.
- **Long work after a press:** draw the answer first, then start the work (`src/app/afterPaint.ts`).
  State set before a chain of awaits that never leaves the page is not drawn until all of it is done.
- **Opening the page:** a production opened inside the app draws its bar (the name and the ways out) first and
  the page right after it (`OpenedProduction.tsx`). The bar says nothing about air. A page load draws it whole.
- **Redraws:** a click should draw the page once. An updater that returns the value it was given still
  costs a redraw; `useQuietState` in `ProductionPage.tsx` avoids it.

Where it stood on 2026-12-30 (middle press, cloud machine, Chrome, 22 cues with pictures): pick a cue
32 ms, or 24 inside one graphic, right after a Take 48; Take, Take off, plus and Update 32, the status
panel 24, Publish changes 40, a switch in the panel 88 (its save copies the production). With 100 cues a
pick takes 48. Apart from the pick right after a Take, no press waited more than a few milliseconds for
other work, the page's one-second clock included.

Opening a production from its card on Home (2026-12-31, the same machine, 100 cues): 336 ms the first time and
190 after it before the bar came first, 24 since. The buttons stood on the page 210 to 280 ms after the press
before, 180 to 280 since (seven presses twice each, the first of each left out).

## 2. Layout — desktop

Two columns in a fixed shell. **The CONTROL AREA under the monitors is the only scroller; every
block in it is content-sized.** The header, the stage head and the cue rail never move. The line
between the two columns is a handle: the rundown is as wide as the operator drags it.

```
┌ header ───────────────────────────────────────────────────────────────────────┐
│ ▤ Show name  [● Ready · on air 1-20 ▾]  00:42:17  (Playout Data Audience 3)   │
│                                        Panel ✓  [Setup ▾]  [■ All out]        │
├───────────────────────────────── main ──────────────────┬─── cue rundown ─────┤
│  ● PREVIEW  <cue name>        ● PROGRAM · ON AIR   L1   │ 1 T Strap ✎ ON AIR L1│
│  ┌───────────────┐            ┌───────────────┐         │ 2 T Topic card PVW L2│
│  │  amber frame  │            │   red frame   │         │ 3 ▶ CLIP ⟲  0:30 2-10│
│  └───────────────┘            └───────────────┘         ⇔ …                    │
│  [⟳ TAKE SPACE] [⟳ Re-take R] [✎ Update U] [» Next N]   │                      │
│  [■ Out 0]                          on air: ● <graphic> │                      │
│  ┌ EDITING PREVIEW CUE · <name> ─── switch to on-air ▾┐ │                      │
│  │ F0 · KICKER   F1 · TITLE   F2 · SUBTITLE           │ │                      │
│  │ OPERATOR NOTE   ▸ Advanced  Layer 1                │ │                      │
│  └────────────────────────────────────────────────────┘ ├──────────────────────┤
│  ▸ ACTIVITY  20:14:02  ⟳ Take · Presenter strap         │ [+ from library][+ …]│
└─────────────────────────────────────────────────────────┴──────────────────────┘
```

- **THE RUNDOWN'S WIDTH IS THE OPERATOR'S** (`docs/CLIP_PLAYBACK_PLAN.md` §6.1, built 2026-09-27;
  `⇔` above). A long show wants a wide list and a graphic with twelve fields wants a wide editor,
  and only the person running that show knows which matters tonight. So the divider is a handle
  (`home/RailResizer`): dragged, moved 20px a press with ←/→ (100px with Shift), and
  double-clicked back to the default. It holds between **320px and 60% of the window**, and the
  width is remembered **per device** (`prefs.rundownWidth` in `spx-gfx-prefs`), never on the
  production, since the same show is run from a 1366 laptop and a 1920 monitor. A width chosen on
  a wide window is only clamped, never rewritten, so it comes back when the window does.
  **The default is 23% of the window and never under 380px** (owner, 2026-09-27): 380px at the
  1366 floor, where the laptop opens exactly as it did with the old fixed column, and about 440px
  at 1920. The plan asked for about 40% at 1920; that left the 1080p monitors 250px tall, under
  the 300px the owner had ruled too small on 2026-08-21, so the default keeps them at 343px and a
  wider list is one drag away.
  **The monitors give way, never the verbs.** A wider rundown narrows the stage column, the
  monitors shrink inside it (never per cue, so they still never jump between cues), and the verb
  column keeps its 206px floor. Each monitor's header shrinks with it - the cue name first, then
  the label - so at the widest rundown on a 1366 window PROGRAM's header ends in an ellipsis
  instead of running under TAKE.
  **The cue editor answers its own width, not the window's.** `.pd-editor` is a CSS container, so
  a band's heading drops above its fields and the settings go to one column when the EDITOR is
  under 620px (§2d, §2e), whatever the window is. The field grid already reflowed to its own
  width; it keeps §2d's measured 250px floor. The control area is still the one scroller.
  Pinned by `e2e/playout-rail-width.spec.ts` (drag, keys, limits, reload, reset, and a
  twelve-field graphic at both sizes with the rundown narrowest and widest) and
  `e2e/playout-fixed-panes.spec.ts` (the one-scroller model with the rundown narrow and wide).
  The phone hides the handle.
- **THE HEADER OPENS WITH NAVIGATION, and ends with the panic control** (owner walk,
  2026-08-29). Left to right: the logo (which is the Home door here), **＋ New graphic**, ← back
  to Productions, the production's name, the playout status, the clock, the workspace tabs - then the
  spacer, and only after it the authoring and air controls. The wizard door was in the right-hand
  cluster and is now the first control after Home, the same order every other shell uses
  (`src/components/AGENTS.md`, NewGraphicButton). That also puts the width of the header between
  it and **■ All out**: a hand reaching for the panic control must never land on navigation.
  **THE RIGHT OF THE HEADER IS WHAT IS PRESSED OR WATCHED LIVE** (owner, 2026-10-03: "the
  playout page is getting crowded, I think share, panel, export, at least could be under its
  own settings tab"). A menu, not a tab, so the monitors stay on screen. **Setup ▾**
  (`home/ProductionSetupMenu.tsx`), left of ■ All out, holds the doors opened before a show:
  Practice (`docs/work-specs/practice-run/spec.md`; a published production offers **Practise a copy**),
  Share (signed in, personal production), the Stream Deck panel with its state, Playout settings,
  Export, and **Add data source…** / **Turn on audience…** while those views are not in the
  switcher. Each item keeps the test id and accessible name its header button had. Choosing one
  closes the menu; Escape and an outside press close it too (home/LibMenu). What must be SEEN
  live shows without opening Setup, left of it so its changing width never moves Setup or
  ■ All out: a team production's chip with its save state, and **Panel ✓** (amber **Panel …**
  while connecting) whenever this page answers a panel, which opens the panel's dialog. Setup and
  both statuses stand down on a phone with the other authoring doors.
  **THE SWITCHER LISTS ONLY THE VIEWS THE PRODUCTION USES.** Data and Audience are views used
  live (fixing a value, approving a question), so they stay views, but a plain production shows
  Playout alone with no switcher. Data is in use once the production has a table, a seed, a
  binding or a live value; Audience once its pool holds an audience card or a vote board, its
  live figures are on, or anything has arrived through the join page. The view you are standing
  on is always listed, so nothing disappears under the operator, and a production that uses a
  view never loses it. **Audience counts what waits** in its inbox ("Audience 3"): a published
  production reads its real inbox every 12 s from the Playout tab; the rehearsal inbox lives in
  the Audience tab, so the count shows there. Pinned by `e2e/production-views.spec.ts`.
  **The output heartbeat is shown only when there IS an output** - see `docs/CLOUD_PLAYOUT.md` §3.
  **It is the playout status now** (`docs/work-specs/studio-day-playout` AC-7, owner 2026-10-01;
  `home/PlayoutStatusControl.tsx`, words from `control/playoutStatus.ts`). One control of fixed
  width replaced four that each knew a part (the SHOW / NOT PUBLISHED chip, Output links, the
  READY line and the CasparCG dot): a colour and a short text, grey offline or unknown, amber for
  attention, green on air and ready, red when something that should work is broken. Its panel
  says which check set the colour, then lists the outputs, the actions (publish, unpublish, Put
  on air, Prepare for Live, Check again), the playout setup (folded once the Bridge answers) and
  the links. Offline, ▶ Start production sits beside it. On a phone it narrows and the panel spans
  the screen. It never blocks a verb.
- **ON A LAPTOP THE NAME OUTRANKS THE EXTRAS** (laptop walk, 2026-09-25). At 1366×768 and
  1280×720 a two-word name ("Quiz Night") shows whole: at 1440px and under the clock stands
  down and the tabs tighten, and under 1366px the
  logo drops its wordmark. The name is still what shrinks for a state nobody foresaw, never
  ■ All out, Take or Out. Pinned by `e2e/productions.spec.ts`.
- **THE SCROLL MODEL (owner report 2026-08-19).** The surface used to be locked to the viewport,
  so a graphic with many fields could not make the page longer and the **editor** — the pane an
  operator changes scores, names and texts in mid-show — grew its own scrollbar instead.
  Measured on a 1080p monitor at 125% scaling (1536×814 CSS px) with an eight-field quiz:
  `.pd-editor` was 178px tall over 240px of content, `.pd-activity` 14 over 20, and the document
  could not scroll by a single pixel. Scrolling that little box during a show is the complaint.
  The rule now, in the owner's own words — *"I don't mind scrolling the whole page… I also don't
  want it too small"*:
  - **Nothing is shrunk to fit.** A complex graphic is allowed to make a long control area.
  - **ONE scroller, and it is not the page (owner, real production test, 2026-09-22).** The
    first cut of this model scrolled the whole PAGE and kept the header, the monitors and the
    rail on screen by making them STICKY. They held still in a plain wheel test, but the owner
    saw them *"still move or bounce when the control area is scrolled"*: anything that moves
    the document moves sticky blocks with it, a trackpad's overscroll bounce most visibly, and
    scrolling the rundown to its end chained into the page. Measured before the fix, the
    document scrolled 611px at 1366×768, 687px at 1280×720 and 238px at 1920×1080. Now the
    shell is `100dvh` with `overflow: clip`, the document has nothing to scroll (0px at all
    three), and `.pd-control-area` - the live cards, the editor, the
    controls panel and the activity log - is the one scroll container, with
    `overscroll-behavior: contain`. The stage head and the rail are plain grid areas that do
    not scroll and have no sticky positioning left to fail. Inside the control area,
    `.pd-editor`, `.pd-card` and `.pd-activity` stay content-sized with no `overflow` of
    their own, so the 2026-08-19 complaint cannot come back: the editor is never a small box.
    `e2e/playout-fixed-panes.spec.ts` pins it at 1366×768, 1280×720 and 1920×1080 by sampling
    every frame while a wheel scrolls the area: the monitors, the verbs, the rail and the header
    move by 0px.
  - **The other scrollers, each because it has nowhere else to go:** the cue list inside the
    rail (a forty-cue rundown), the Data and Audience sub-pages (which take the whole body while
    open), and the `⋯` menu and the Playout panel. The lists and sub-pages are `overscroll-behavior:
    contain` too, so reaching the end of one never hands the wheel on.
  - **Both popovers go through `home/LibMenu`**, the shell Home's row menus use, so which WAY
    they open is MEASURED rather than assumed and each caps its own height. It measures against
    clipping ancestors, not only the fold: the cue list is its own scroller, so the last cue's
    `⋯` was cut off by the LIST while still clearing the bottom of the screen. Adding a popover
    to this page means using that shell and giving its class a `--up` rule, never hand-rolling
    one again (which is how both of these came to open downward only). The shell also decides
    how a popover CLOSES: an outside press is listened for, not caught by a covering backdrop,
    so moving from one cue's `⋯` to the next takes one press rather than two.
  - **The phone (≤900px) stacks and scrolls as one column, deliberately.** Same fixed shell, but
    there is no room to hold the monitors and the rundown still beside a scrolling control area
    - a phone would be left a sliver of editor. So `.pd-body` is the one scroller there, the
    monitors and the rundown scroll with it, and the verb bar is pinned to its bottom, because
    on a phone the verbs are what must never leave the screen.

  **Measured before and after**, same production and graphic, driven for the acceptance pack:

  | | monitor block | the editor | the page |
  |---|---|---|---|
  | 1920×1080 | 442px (41%) → **323px (30%)** | fit either way | did not need to scroll |
  | 1536×814 | 334px (41%) → **254px (31%)** | 62px hidden → **0** | could not scroll → did not need to |
  | 1536×560 | 334px (60%) → **188px (34%)** | 62px hidden → **0** | could not scroll → **scrolls 165px** |

  A VISUAL ACCEPTANCE PACK exists for this change (the contract is in
  `docs/INTERACTIVE_PLAYOUT_PLAN.md`, "Verification contract"): five before/after pairs from the
  real app — the reported size, nominal 1080p, scrolled to the bottom of a short window, the Data
  tab, and the phone — with the repeat-by-hand sequence. It asked two things: whether the capped
  monitors are now too small to judge a graphic by, and whether the space they free to the right
  of PROGRAM reads as sized or as unfinished.

  **READ BY THE OWNER 2026-08-21. Both questions answered, and the read opened three more.**

  - **At 1536×814 the cap is RIGHT** — *"The gap and monitors are not too small; I think they're
    fine."* The empty column is accepted for now: *"Right now, I can't come up with anything for
    that area, so it's fine."* This size is settled; do not re-open it without a new complaint.
  - **At 1920×1080 the cap is WRONG, and it is the opposite complaint** — *"that actually looks
    pretty bad… I think that it has too much empty room at the bottom and the monitors are
    unnecessarily small."* A flat `26vh` answers the 814px window and wastes the 1080p one: the
    monitor block is 323px with over 500px of page below it doing nothing. **The rule the cap
    should express is not a fraction of the viewport, it is what is LEFT** — the monitors take the
    room nothing else needs, floored and ceilinged. Owner's tie-breaker when they compete:
    *"if the graphic needs controls, I would rather have the controls big than the monitors too
    big."*
  - **…but sizing off leftover room must not make the monitors twitch.** *"it's also important
    that the program and preview monitors don't jump between scales depending on what graphic we
    are looking at."* That is a constraint on the fix AND a defect that already exists: the cap is
    a grid track of `--pd-monitor-h * min(--pd-ar, 16/9)`, and `--pd-ar` is the PREVIEWED
    GRAPHIC's own ratio — so selecting a 9:16 or square cue narrows both monitors today. Whatever
    replaces the flat `vh` has to be computed per PRODUCTION (the pool's worst case), never per
    cue, or it trades one twitch for another.
  - **At 1536×560 the verb bar scrolling under the sticky monitors is a real hazard** — *"I think
    it's a bit scary that you scroll the monitors on top of the take buttons… I think the buttons
    should be visible."* Correct by this document's own §2 rule: what must never leave the screen
    is STICKY, not small — and the verb bar is the one block that carries TAKE and Out. It is
    currently neither sticky nor protected.
  - **The proposed answer to both, from the owner: put the verb bar in the empty column beside
    PROGRAM.** *"the buttons would fit to the right of the monitors."* It is one change that
    spends the dead width, takes the bar out of the vertical stack (so the monitors can grow into
    the height it frees at 1080p), and makes the bar part of the sticky monitor block instead of
    something that scrolls away. Treat it as a BREAKPOINT, not a move: below the width where a
    verb stack fits beside PROGRAM the bar returns underneath. `■ All out` stays in the header
    regardless — it is the panic control and its distance from the others is deliberate.
  - **THE MINIMUM SUPPORTED WINDOW IS 1366×768** — sanctioned and then set by the owner the same
    day (*"we don't have to fit everything on any size. We can have a minimum that we need to
    use."*). It is the budget-laptop floor, the hardware a first production runs on. Below
    it the phone breakpoint takes over. **1536×560 is therefore not a design target** — it is a
    resized browser, and what it owes is degrading without breaking, not fitting. The verb bar
    sits beside PROGRAM down to 1366 and returns underneath below it.

  **BUILT 2026-08-21, on the three surfaces of the time, and measured.** Three changes, each answering one of
  the findings above:

  1. **THE STAGE HEAD.** `.pd-stagehead` wraps the monitors AND the verb bar, and IT is what
     sticks. The bar can no longer scroll away under the monitors, which is §2's own rule applied
     to the one block carrying TAKE and Out.
  2. **The bar sits BESIDE PROGRAM at and above 1366px** — the minimum supported window, so the
     breakpoint and the floor are one number. It is two verbs across with TAKE spanning the pair
     on the first row, not a single column: six verbs stacked need ~294px, which is TALLER than
     the monitors at 1536×814, and the stack would then set the head's height instead of the
     picture. Below 1366 the bar returns underneath, unchanged.
  3. **The monitor cap grows with the window** —
     `clamp(170px, calc(26vh + (100vh - 768px) * 0.28), 38vh)` in place of a flat `26vh`, from
     the 768px floor of the minimum supported window. Viewport-derived on purpose: sizing it from
     what the editor leaves over would resize the monitors whenever a cue with a different field
     count was selected, which is the same twitch in another costume.

  **Measured, same production and graphic, before → after:**

  | | PREVIEW picture | sticky head | page scrolls |
  |---|---|---|---|
  | 1920×1080 | 281px → **368px** | 323px (30%) → **410px (38%)** | 0 → 0 |
  | 1536×814 | 212px → **225px** | 254px (31%) → **267px (33%)** | 0 → 0 |
  | 1536×560 | 188px → **170px** | 188px (34%) → **224px (40%)** | 165px → **148px** |

  The 1080p picture is a third bigger, which is the complaint. 1536×814 — the size the owner
  ACCEPTED — moves by 13px of picture and 13px of head, so what was accepted stays accepted. At
  1536×560, below the supported minimum, the head takes a larger share BY DESIGN: it now holds
  the verb bar, which is the point. No pane on any surface has a scrollbar of its own.

  **THE MONITORS ARE WIDTH-LIMITED, NOT HEIGHT-LIMITED — do not re-open this without new
  numbers.** 257px of the 1080p page is still empty below the last row, and the owner asked the
  obvious question: spend it on the monitors. It cannot be spent. Measured at 1920×1080, the
  stage column is 1540px and it is full — 1321px of monitor grid (two 655px frames), a 176px verb
  column, and the 380px cue rail beside it. A frame is `width: 100%` with the stage's
  `aspect-ratio`, so **every extra pixel of picture HEIGHT costs 3.56px of WIDTH** (two monitors
  at 16:9). With ~26px of width to spare before the verb buttons stop being readable, that is
  about seven pixels of picture. The same holds wider: at 2560×1440 the picture is 547px where
  the width would allow 559, so the 38vh ceiling binds by twelve pixels.

  The empty room is BELOW the page and the monitors cannot reach it. Growing them means taking
  width from the cue rail, from the verb column, or putting the verb bar back underneath — and
  the best of those is worth about 9%. **Owner decision 2026-08-21: leave it.** The pack measures
  `slackBelowLastRow` on every dashboard frame so the next person asking this question starts
  from the number rather than from the impression.

  **The cue's aspect ratio no longer sizes the monitors.** `--pd-ar` is the PRODUCTION's stage,
  derived exactly as `buildOutputPayload` derives it and as the exported controller already baked
  it, so both surfaces agree on one canvas. Both frames wear that ratio and a differently
  shaped cue is LETTERBOXED into it — `Math.min` contain-fit, the arithmetic `src/output/stage.ts`
  has always used, so PREVIEW now behaves like the renderer it is previewing. PROGRAM's frame was
  hard-coded `16 / 9` and follows the same stage now, which is what a 9:16 production always
  needed.

  **Where that read was done: `docs/acceptance/owner-pack/index.html` §2** (rebuilt 2026-08-21 by
  `node scripts/acceptance-pack.mjs`). It carries both questions verbatim over frames of the real
  app at 1536×814, 1536×560 and 1920×1080, on **all three surfaces of the time**. Each frame carries the
  geometry read off the live document at capture time, which reproduces the table above and adds
  the number the second question is actually about: the empty width beside the PROGRAM frame is
  **378px at 1536×814, 612px at 1536×560, 516px at 1920×1080**.

  **On 2026-08-21 the surfaces were MEASURED not to diverge, not argued not to.** The hosted
  control page (retired 2026-11) reported the identical geometry to the in-app page at both sizes:
  254px / 31% / 378px at 1536×814, 188px / 33% / 612px at 1536×560, no pane with a scrollbar of
  its own on either.
- **Monitors are 16:9, side by side, equal, and CAPPED near 30vh** — owner, same report: *"we
  should rather make the preview and program screens a bit smaller… you see what's out all the
  time"*. Uncapped they took 41% of the height (442px of 1080). The cap is expressed as a grid
  TRACK WIDTH, not as a height: a frame is `width: 100%` with the graphic's own `aspect-ratio`,
  so clamping its height directly would letterbox the picture inside a box the component
  measured for something else. The track width that keeps both monitors under the cap is
  `--pd-monitor-h * min(stage ratio, 16/9)`, where `--pd-ar` carries the production's own ratio
  as a bare number. The pair stays flush LEFT, sharing an edge with the editor card below; above
  1366px the verb bar occupies the width the cap frees to their right, and below it the bar sits
  under them and shares that same left edge.
  **`--pd-ar` IS THE PRODUCTION'S STAGE, never the previewed cue's** (fixed 2026-08-21; it was
  the cue's, so selecting a non-16:9 cue narrowed both monitors — the "monitors don't jump between
  scales depending on what graphic we are looking at" rule, broken by the mechanism enforcing the
  cap). It is derived the way `buildOutputPayload` derives it, which is also what the exported
  controller has always baked in, so both surfaces agree on one canvas. A cue of another
  shape is letterboxed into that stage rather than resizing it. PVW wears the amber frame, PGM the red one. PGM's header carries the layer
  badge of what is up.
- **A monitor is a monitor: `pointer-events: none` on its iframe.** A click that lands inside
  moves focus into a document that does not listen for the verb keys, so SPACE, N and 0 go dead
  with nothing on screen saying why. The exported controller always did this; the React pages
  did not, and the capped monitors are what put a monitor under the pointer where a gap used to
  be.
- **The verb bar shows its keyboard shortcuts** as chips: TAKE `SPACE`, Re-take `R`,
  Update `U`, Next `N`, Out `0`, and `↑`/`↓` walk the rundown; a server clip's Pause carries `P`
  (§2h), which toggles it. `■ All out` lives in the header,
  away from the others, because it is the panic control.
- **Undo (Ctrl+Z) takes back a New game too** (#4201): rundown edits made since come first, then the
  scores go back on air and into the cue, or into the production data a score is bound to. A score
  changed since is left alone, and the note line says so. It holds for five minutes after the press,
  and no other live press is undone.
- **A cue can have its own shortcut** (the row's ⋯ › Shortcut; playout-workflow-simplification
  D13). The key pressed in the dialog is the assignment, saved and working at once. It binds by the key's position with Ctrl, Alt and Shift, so Å, Ä, Ö, Shift+1,
  Ctrl+K or F2 work, and the rundown shows the layout's own label. Refused, each in one line: the
  verb keys with or without Shift, Ctrl+Alt (AltGr), F5, F11, F12, Ctrl or Ctrl+Shift with N, R, T,
  W, Tab, Page Up or Page Down, and the rundown's Ctrl+C, X, V, Z, Y. A key another cue holds offers "Move it here".
  A keypad key counts by its place, with Num Lock on or off: one that no cue has keeps its arrow or `/`.
  Shortcuts saved as a letter (`v`, `shift+f`) keep firing. Typing, a dialog, an open menu and the
  Data and Audience views keep the keys quiet.
- **A timed cue counts on its row and over PROGRAM** (docs/RUNDOWN_AUTOMATION_PLAN.md §2.0, built
  2026-10-03 for unpublished productions). The cue editor's Ends row times a graphic cue: after so
  many seconds ON AIR, Out, Next cue (the next graphic cue in the rundown) or both. The countdown
  starts when PROGRAM says it holds the cue, never at the press. `H` holds the countdown that fires
  soonest and resumes it, whatever is selected; the chip over PROGRAM carries Hold and Manual, and
  Manual has no key because it is final. An end action more than 5 s late is marked missed on its
  row and never runs. Nothing automatic moves the selection or PREVIEW.
- **There is no PREVIEW verb on the production page** (owner, 2026-08-22 — "you can drop
  preview"). Selection already IS the preview gesture, and their PVW monitor is a local stage
  that follows it, so the button re-selected the cue that was already on it and its key `P` did
  the same. It was reading as the second-loudest control on a bar where everything else changes
  air. The EXPORTED controller keeps its `→ Preview`, where the word means something else
  entirely: it puts the cue on a real second output stream. Its key is `V` since 2026-10-02:
  `P` is pause on the production page, and one key means one verb everywhere.
- **THE VERB BLOCK IS TWO COLUMNS WIDE AT EVERY SIZE, with TAKE spanning the pair.** It sits
  between the cue list and the monitors, and that space is not decoration — "this is a very
  important space on the screen, so it can't just be one small column that you can miss" (owner,
  2026-08-22). A tall window spends its slack on BUTTON HEIGHT, never on gaps and never by
  collapsing the block to a single narrow column, which is what it used to do above 960px.
- **The TAKE control is a TOGGLE, and the button IS the key** (owner decision, acceptance pass
  2026-08-06 — "put something on and take takes it off; it should go in and out with space" —
  corrected 2026-08-07 after a production: `SPACE` took a live cue OFF while the button beside
  it RE-TOOK, so one surface had two behaviours and the label read wrong to a hand already on
  the key). Following SPX, one control turns a graphic on and off: it reads **⟳ TAKE `SPACE`**
  off air and **■ TAKE OFF `SPACE`** while that cue is live, and the click does exactly what the
  press does. `0` means Out from either state. **Since 2026-09-16 the operator can choose a second
  mode for this one control** - SPACE previews first, then airs - and the button wears a third
  face for it; §2f is the contract.
- **RE-TAKE is a SECONDARY control** — Take on a cue that is already live: it sends the cue's
  current values and replays the entrance, which is the graphic's own reset. That makes it the
  gesture for airing the NEXT row onto a layer that is already up (load the row, `R`), which is
  how the quiz bank walks. Its own button and its own key, never the primary button's live state. Like every other verb it stays in place and greys out when it
  does not apply, so nothing on the bar moves sideways at the moment a cue goes live.
- **`↑`/`↓` walk the rundown**, selecting a cue exactly as clicking it does (to PREVIEW in the
  default mode, a cursor move in the other - §2f; nothing airs either way). With the toggle,
  that makes the whole surface operable from the keys alone — which is
  also what makes a **Stream Deck** work today, since one is a keyboard emulator by default. A
  Companion connection with live button state is filed, not started
  ([issue #809](https://github.com/NoaCG/NoaCG-Studio/issues/809)): every action it needs is already a named verb in
  the keymap below, and every state it would light is plain data in one store (§2g).
- **The keymap is ONE module, `src/components/playoutKeys.ts`**, read by the production page
  (the exported controller carries its own copy because it ships without React). Written twice,
  it diverged: until 2026-08-18 the **hosted control page (retired 2026-11) had no verb keys at all** — the page a
  class operates from was the one where `↑`/`↓` did nothing — and its TAKE re-took a live cue
  instead of taking it off, the exact behaviour §2 says one surface must never wear twice. A new
  key or a changed meaning goes in that module and in the controller's `keydown` block, never in
  a surface.
- **The editor edits the PREVIEW cue by default** and its heading says so ("EDITING PREVIEW CUE").
  A switch offers the ON-AIR cue instead, where ✎ Update pushes edits live. Before the first
  publish that cue is UP rather than on air, and every word of the editor says so
  (playout-workflow-simplification D12).
- **An edit to the ON-AIR cue says it has not been sent.** Data never airs by itself — that is
  the staged-vs-take rule and it does not change — so the surface has to say when what is on
  screen is ahead of what is on air: the fate line names how many changes are waiting and ✎
  Update wears an amber dot. It compares against what was last SENT, never against the stored
  cue, since those legitimately differ.
- **A press keeps another page's correction** (#3990, #3998). A correction made on another page is
  heard on air seconds before its saved cue arrives. A ✎ Update, a Re-take, a Snap or a live button
  pressed in between sends the corrected part as it is on air, and the note line says so for the
  first three. That covers the cue's text, its typed OGraf values, and its place, size and style.
  A Take still waits for nothing. Changing the same part here makes it this page's again
  (`control/airCorrections.ts`).
- **Activity is one collapsed line** at the bottom; it expands. It earns its place most when
  several operators share a production, where "did that take go, or was that somebody else?" is a
  real question.
- **A production DATA row loads into the edited cue** where the Data workspace has a table whose
  column names match this graphic's field titles (`control/cueData.ts` - one matcher, including
  the A/B side gesture). The production page matches LIVE against the show.

### 2d. The cue editor's field grid — the one rule, and the open question

**The rule (binding).** `.pd-fields` is `repeat(auto-fit, minmax(<floor>, 1fr))`, and that floor
is a HARD track minimum: a control whose own min-content is wider than the floor does not widen
its track and does not shrink — it **overflows, and the next column paints on top of it**. So the
floor is the widest control's min-content, measured, never a round number that looked right beside
a text box. A number control is `−`(40) + value(64) + `+`(40) + the captioned step size(77) +
three 6px gaps = **245px**; the floor is 250px. Two structural backstops sit behind the
arithmetic, because the next control added here will not be in it: a control row inside
`.pd-fields` may **wrap** (a taller field is merely ugly; an overlapping one is unreadable and
silent), and `.row > .ctl-num` carries an explicit `flex-basis` rather than `auto` — a bare
`<input type=number>` reports ~170px of content, and a flex line breaks against BASE sizes before
anything shrinks, so an auto basis makes the backstop fire at widths where everything fits.
Pinned by `production-controls.spec.ts` at 1366/1536/1920/2560, as overflow rather than as a
screenshot: the column count changes with the window, so the invariant is "no field is wider than
its own track".

**The verbs beside PROGRAM stack in one packed column** once one fits — the threshold is the
arithmetic (6 buttons + 5×6px gaps + the chip against `--pd-monitor-h`), 960px of viewport height
— and the slack goes into the BUTTONS, never the gaps. `align-content: stretch` with nothing left
to stretch inflates the pitch instead, which is what put six 40px buttons on a 75px pitch at
1920×1000. Below the threshold the two-up grid stands, because six 44px verbs are taller than the
monitors on a short window.

### 2e. Grouping — the editor is a stack of BANDS

Owner, 2026-08-21: *"If we have a scoring system then everything that fits one team should be on
one row or one column and the other team is in the next row. There would be some logic in how we
build up the dashboard."* Before this the fields flowed in field order into whatever number of
columns the window afforded, so a scoreboard read as one long undifferentiated row — Team A,
Score A, Team B, Score B, Period, Clock, two colours, the note — with the playout layer left alone
on a second row.

**The rule, and it is the whole rule: grouping is DERIVED from the template, never authored.**
`control/cueFieldGroups.ts` knows about no graphic type, and the constraint is the owner's own next
sentence — *"we have no idea what kinds of graphics we will have in the future"*. It reads the same
A/B side tokens `control/cueData.ts` already reads to load a teams table into one half of a board:
if that rule is good enough to decide which fields a data row fills, it is good enough to decide
which fields belong beside each other. When it is not confident it returns ONE unlabelled band
holding every field, which renders byte-for-byte as the flat flow always did. **A wrong grouping is
worse than none** — it tells an operator two fields are related when they are not — so every guard
fails toward the flat flow:

- **Two fields a side, on both sides.** One "Team A" among eight unrelated fields is a coincidence.
- **The sides must MIRROR each other**: their titles with the side token removed have to overlap.
  "Camera A / Camera A note" against "Sponsor B / Sponsor B url" is an A and a B, not two halves.
- **A lettered LIST is not a board.** A quiz titles its fields "Answer A", "Answer B", "Answer C",
  "Answer D" — the same shape with the same first two letters. A single capital letter standing as
  its own word past B is the tell, and a two-sided board never has one.

Measured over the whole catalog on the day it shipped: **33 of 504 designs group** — every
scoreboard, match board, series bug, match-up and head-to-head — and 21 more carry side tokens and
are refused, every one of them a quiz or a bracket whose sides are a data column rather than a pair
of field sets. No false positive, no false negative.

**A band's heading is the operator's own word for that side** — the value of its first field, which
on every two-sided board we ship is the name. "ARC" over "YLE12" says which half of the board you
are editing in the language of the show; "Side A" over "Side B" only says that a split exists. It
falls back to `Side A` on an empty value or one longer than 20 characters (a heading is a glance,
and a wrapped one is worse than a generic one). The shared band is headed `Both`.

The heading sits in a 92px LEFT GUTTER so the bands read as rows across, and drops above its band
when the editor is under 620px wide (a container query on the editor since 2026-09-27, so it
answers the room the rundown leaves rather than the window). A band's fields keep the auto-fit grid from §2d, **capped rather than `1fr`**: three
fields stretched across a 2560px band gave a team name a 663px box and pushed the three so far
apart the band stopped reading as one thing.

**Cue SETTINGS are not content.** The operator note (the cue's) sits under a hairline in its own
strip, out of the field grid — it is not something the graphic shows, and flowing settings in
beside the content fields is exactly what left the layer alone on a second row looking like a
field nobody finished. **The playout layer (the graphic's) sits under Advanced** below it since
2026-09-27 (`docs/CLIP_PLAYBACK_PLAN.md` §6.5): closed, with the number in its one-line summary
(`Layer 21`), because most productions never change it. When another graphic
shares the layer the summary says `· shared`, and the rundown's shared-layer number opens it (§5).

The production page's editor renders this from one module, docs/CONTROL_PANEL_PARITY.md §4.

**Still open**: a shared title PREFIX ("Team …", "Score …") as a weaker grouping for what the side
rule refuses. Nothing in the catalog needs it today, which is why it is not written.

### 2f. Two Space modes - the operator's checkbox (owner 2026-09-10, built 2026-09-16)

**The ask, in his words** (the retired owner rulings ALIGN-2026-09-10-3): *"I think we need to have
a checkbox for this so the operator can choose for themselves. One is that you press Space and it
goes to the preview and then you press Space again and it goes to program. That would mean that
when you go up and down the queue list, nothing gets automatically put into the preview. If the
graphic that you have chosen is selected in the queue list and it's in the program, then when you
press space again, it disappears from the program and is just in the preview. It works like a cut
button on a mixer."* The other mode is today's toggle, unchanged.

**The setting.** A checkbox, **Rundown: `SPACE` to Preview**, in the verb bar under the on-air chip on
both surfaces (`components/SpaceModeToggle.tsx`, and the controller's own copy). It sits
beside the key it changes, not on a settings screen, for the reason the playout layer sits in the
cue editor: the operator decides this with a hand on the key. Unchecked is the default. It is a
person's habit, so it is a device-level preference, `spaceMode` on `model/prefs.ts` beside the
other workflow defaults - per browser, never synced, unversioned: one word with a safe default,
and an unknown value reads as the default (`control/spaceMode.ts asSpaceMode`). Production pages
on one machine share it, read when a page opens and deliberately not followed live
across tabs (a mode arriving from another tab would move PREVIEW under an operator mid-show);
the exported controller keeps its own store on the relay's origin. The phone hides the checkbox
with the on-air chip: the mode names a key a phone does not have, and the TAKE button still
follows whatever a wider window set.

**The model (binding). SPACE always acts on the SELECTED cue, and reads that cue's state alone:**

| the selected cue is | `take` (default) | `preview-then-take` |
|---|---|---|
| on air | off air | off air, **and it becomes the cue on PREVIEW** |
| on PREVIEW, off air | airs | airs, and **stays on PREVIEW** |
| neither | cannot happen: selection is preview | **goes to PREVIEW**; nothing airs |

- **PREVIEW shows what the Take leaves on air** (issue #3381, `control/previewScene.ts`): a cue
  of an OBS scene graphic is drawn with the scene's other graphics that are up, as the scene link
  will draw them, and a held or staged All-together folder with all its graphics. Each is painted
  by its layer and, on one layer, in pool order, as the output stage paints them. Anywhere else a
  cue's Take adds one graphic to the whole output, and PREVIEW shows it alone. A held FOLDER goes
  on PREVIEW too in `preview-then-take` mode: one press shows it, the next takes it.
- **"On PREVIEW" is ONE cue or folder on every surface, the last one put there, held synchronously** -
  page state on the production page, a `stagedId` on the exported controller set the moment the
  preview rows are sent, never read back off its log poll (a decision that waited for the
  poll previewed twice under the owner's two-press gesture and aired nothing). It is never
  stored: a check of what is about to air does not survive a reload, so a reloaded page starts
  with PREVIEW empty ("nothing in preview") and the button reading **→ PREVIEW**. The exported
  controller's PREVIEW is still the real second stream, one tally per layer; in
  `preview-then-take` mode staging stops the other graphics on that stream so it shows the one
  cue the label names, exactly as the React monitors do, and in `take` mode the stream keeps its
  accumulating behaviour, which SPACE never consults.
- **Staging REPLACES what was on PREVIEW.** A replaced cue that is on air stays on air: PREVIEW
  is a check, never a tally. So the cut from a cue the cursor had left - Anna on air, Ben staged,
  back to Anna, SPACE - takes Anna off and puts her on PREVIEW in Ben's place.
- **Off-air is one press in both modes, on purpose.** A hand that learned "SPACE takes a live cue
  off" in one mode must never find a second press between it and a clean screen in the other.
  `0` still means Out from either state and never touches PREVIEW. **One exception** (owner,
  2026-09-29, §2i): on a held One-by-one folder header SPACE steps to the next cue while cues remain,
  and the button says so; `0` still clears that folder in one press.
- **The editor follows the SELECTION on both surfaces** - what the exported controller has
  always done - and the PREVIEW monitor follows only the staged cue. The kicker reads **EDITING
  SELECTED CUE** while the cursor is ahead of the monitor, PREVIEW CUE once SPACE has caught it
  up; the too-long warning is shown only when the edited cue is the one PREVIEW measured.
- **The button IS the key, so it has three faces**, all from one decision (`spaceAction`):
  **→ PREVIEW** (amber, the preview colour - never red, because the press airs nothing),
  **⟳ TAKE** and **■ TAKE OFF**. Ticking the box stages what was on PREVIEW so the picture stands
  still; unticking makes the selection the preview again.
- **A checkbox is not typing.** The verb keys stand down while the operator types, and a checkbox
  is an `INPUT` that keeps focus after a click, so the SPACE after ticking one (this box, or a
  toggle field in the cue editor) flipped it back instead of taking. `typingInto` in
  `components/playoutKeys.ts`, and the controller's copy of the rule, now count only inputs
  that take text; the verb handler's `preventDefault` is what stops the native toggle.

**Why this reading of "a cut button on a mixer".** A mixer's cut swaps PVW and PGM in one press.
His first two sentences make airing a separate press from previewing, so the swap's forward half
is not what he asked for; its return half is exactly his third sentence - what leaves PROGRAM
lands on PREVIEW. That is the cut here. A reading where SPACE on a live cue only staged it, and a
second press took it off, was rejected for the off-air reason above.

**Where it is decided, and pinned.** `control/spaceMode.ts` holds the decision (`spaceAction`),
the three faces' words (`SPACE_FACES`), the checkbox's tooltip and the empty-PREVIEW label;
`components/playoutKeys.ts` hands them to the production page (`takeFace`, `useSpaceMode`), and
`control/productionControllerHtml.ts` interpolates them into the exported controller at
generation time, the decision as the table of its eight outcomes (`spaceActionTable`) - nothing
about the mode is written twice. Both modes are pinned
on the in-app page and the exported controller in `e2e/production-controls.spec.ts`, the storage
contract in `e2e/hosted-control.spec.ts`.

**A button that something else turned** (#4835, `src/control/takeTurned.ts`). Another screen, a panel, a
timed step or a graphic that clears itself can turn TAKE into TAKE OFF, or back, under an operator's
finger. A click or SPACE made before that, or within 0.7 s after the page drew it, does nothing, and the
note says why. What the operator's own press asked for never holds the next one, also a Clear or Next
that ends a card, or an edit or Undo that moves a One by one folder's step. A panel's key is never held,
and Out and All out always go. The exported controller carries the same rule and the same double click
rule as source (#4915), and SPACE held down there is one press, as here.
Enter held on a focused button is one press too (#4988, `src/control/heldEnter.ts`), on both pages and on
the exported control panel; the next press of it counts. Only a button that steps a value or a place still
being set, marked `data-held-runs`, runs on while Enter is held.

### 2g. The clip clock and the server's word (built 2026-09-28)

`docs/CLIP_PLAYBACK_PLAN.md` §6.3, §6.4 and §6.7, phase 2. The operator counts the director out of
a clip, so a clip on the playout server gets **one clear number**, and the page says what the
server actually holds rather than what it last asked for. None of it appears in a production with
no server cue.

- **Where.** Under the verbs, beside PROGRAM, and only while a server clip is on air
  (`home/ClipClock`). It takes the height the verb column has left and never more: it is a
  `container-type: size` box, so its number scales with the box (`cqh`) and cannot make the stage
  taller. The verbs keep their own height while it is up. With less room the line under the number
  goes first (under 96px), then the head and the number share one thin row (under 60px), which is
  what a 1366×768 window gets. On a phone it is a 64px band in the stacked column (§3).
- **What.** `ON AIR 2-10` and the cue's name, then the remaining time of the part of the clip that
  plays (`-0:42`; a trimmed clip counts its own length, never the file's), then what happens at the
  end: `then holds the last frame`. The last ten seconds turn the box red and the last five pulse
  it; the digits count either way, so colour is never the only signal, and a reduced-motion setting
  stops the pulse. At zero it turns amber and counts up, `HOLDING +0:03`, because the last frame is
  still on air. Paused, it reads `PAUSED -0:09` and stands still, a paused loop included. A looping
  clip shows its time small and grey with `loops until Out`, and never warns. **One clock, one
  clip**: it follows the clip or audio file taken last; any other one on air shows its time on its
  own row. A still has no end to count to and gets no clock: the server's reading says what plays,
  and before the first one lands a still is known by its length in the server's list: none, or a
  single frame.
- **Honest about certainty.** The number is the server's, read by the Bridge (`BRIDGE.md` §5), and
  it counts on between readings. It says **`estimated`** when it is this page's own count from the
  Take instead: a Bridge from before 0.4.2 or a server it cannot read, no reading for three
  seconds, or a length nobody reported. A clip the server has accepted but not yet put on the
  layer (about a tenth of a second on 2.5.0) keeps the Take's own count without the word.
- **The monitors** (§6.3). PREVIEW of a server clip shows its picture, a small **`STILL`** tag
  (the page never has the server's moving video, and an operator who does not know that could wait
  for a picture to move) and the clip's length in the corner. PROGRAM shows the picture of the
  clip the clock follows, under the output stage so graphics on air draw over it as they would on
  the channel, and no time: the clock is beside it. A still taken last is the picture PROGRAM
  shows, though the clock stays with the clip. With no picture, PROGRAM names the clip.
- **The rows** (§4) show each server clip's remaining time, `NEXT ON SERVER`, `replaced on the
  server`, and anything unidentified on a rundown slot.
- **It never re-renders the page.** The store has two parts (`control/serverPlayoutStore.ts`): an
  OWNERSHIP part the verbs, All out and ON AIR read, which moves only when what is on air changes,
  and a TIMING part only the clock and the rows' times read. `e2e/playout-clock.spec.ts` counts
  renders to prove the page stays still while the clock moves, and that the verbs and All out are
  right after a clip ends on the server.
- **Nothing on the page airs by time.** The poll reads, the clock draws; no timer fires or queues a
  clip. Pause and Resume are named verbs in the keymap, dispatched by the page's `onVerb` like every
  other, and `P` toggles them (§2h).

### 2h. A clip's settings and Play next (built 2026-09-28)

`docs/CLIP_PLAYBACK_PLAN.md` §6.4 to §6.6 and §6.9, phase 3, with NoaCG Bridge 0.5.0. A server clip
or audio file's editor has the same shape as before, with its settings where a graphic's fields
would be. None of it appears for a graphic or a server template.

- **At the end**: Hold last frame (the default and every older cue), Clear, Loop, Play next, as one
  row of four buttons with what the choice does after it in muted type (`Clears the layer at its
  end, fading out over its last 0.5 s`, `Then plays STUDIO_BG (cue 5, after 2 graphics)`). A still
  has no end, and says so in place of the buttons.
- **Play next** plays the next clip or audio cue on the same channel and layer, looking past
  graphics and anything on another layer, found in the rundown as it stands at the Take. When
  nothing qualifies the button is off and the line says why: nothing after it on its layer, a
  still, a clip under two seconds, one whose kind or length the server's list has not given. A
  clip whose own Play next cannot be found cannot be taken, and says so, rather than holding in
  silence. The Bridge runs the sequence (`BRIDGE.md` §3), so it plays on with the tab hidden or
  closed.
- **Fade**: In and Out, each Cut, Short (0.5 s) or Long (1 s). The incoming clip's fade in is the
  mix between two clips; the fade out is used when a clip ends into nothing, on Out and on Clear.
- **Level**: a slider from -60 to +6 dB with its value and Reset. It applies at the next Take, as
  the clip's own audio filter, and says so while the clip is up. There is no live fader.
- **Advanced** (closed, `Channel 2 · layer 10 · whole clip`): the channel and layer, which belong to
  the file and every cue of it, Start at and End at in the file (`1:05.5` or `65.5`; refused in
  place when the end comes first or either lies past the file's end), and, on an item saved before
  the server's kind was kept and not in its list, the kind.
- **Only what the Bridge and the server can do is offered.** A control that would add a setting is
  off, saying why in its tooltip, unless the Bridge lists the feature and the server the capability
  (`BRIDGE.md` §3a); Hold, Cut and Reset are always there, so a cue is never stuck. A cue that
  already carries a setting nobody here can play has Take off, and the editor and the Take button's
  tooltip say what would let it go (`This cue clears at its end and fades. Update NoaCG Bridge to
  take it, or set it to Hold and set its fades to Cut.`). A cue with no setting of its own sends
  exactly what it always did.
- **The clock** (§2g) reads **`TO STUDIO`** while another clip follows: the time until the run ends
  on air, every fade's overlap taken off (three 10-second clips with two 1-second fades end after
  28 seconds), `?` when a length is unknown, and the warning is on it alone. The clip's own time goes
  small beside what plays next: `clip -0:09 · next INTRO_VT 0:20`. A run that ends in a loop has no
  studio time; the clip's own time is the number, with `then loops until Out`. A clip set to Clear
  reads `then clears to studio`, and the clock goes when the layer empties.
- **ON AIR follows the server**: when the server switches to the next clip by itself its row takes
  ON AIR, the one after it wears `NEXT ON SERVER`, and the selection stays where the operator left
  it.
- **`P`** pauses the clip on air, or resumes it: the selected cue's clip when it is the one up, else
  the one the clock follows. It is bound only while Playout is on screen, never while typing, and a
  held key does not repeat it (`components/playoutKeys.ts`).

### 2i. Folders (built 2026-09-28)

`docs/CLIP_PLAYBACK_PLAN.md` §6.2, §6.5 to §6.7 and §7, phase 4. A folder groups cues in the
rundown and decides what one Take of it does. Only the production page has folders: the exported controller, the output and a pack see the flat rundown they always did.

- **Making one**: click a cue, shift-click another, and the bar under the list says how many are
  selected and offers `▤ New folder` (as Home's library selects, with no checkboxes; a press on the
  list's background clears it). A cue's `⋯` makes a folder of that cue, or of the selection when
  the cue is in it. A new folder is One by one, named `Folder N`, and nothing else moves: not the
  cursor, not PREVIEW, not what SPACE takes.
- **The header row** is one line like a cue's: grip, `▾`/`▸` to collapse, `▤`, the name with
  how many cues are in it, `(continued)` on a later run of a folder an older build split, how it
  plays, what is on air of it (`ON AIR`, `2 OF 3 ON AIR` for part of an All-together folder,
  `1 ON AIR` for a One-by-one folder, `NOT TAKEN` when its last Take put nothing up), and for
  Play through the slot it plays on. Its cues sit in under it by one step. A collapsed folder
  carries what its hidden cues would show: the tally, a shared layer (the badge opens the folder and
  the layer's setting) and "replaced on the server". Collapse belongs to this browser, one record per production (src/model/folderCollapse.ts); a
  production's stored `collapsed` is only where a browser with no record starts.
- **Moving**: drag by the grip. Where it lands is the third of the row under the pointer: the
  middle third moves a row as it always did, and the top and bottom thirds land before or after that
  row and join its folder. On a header the top quarter lands above the folder and the rest **last in
  it**, open or collapsed, with the whole folder lit as the target (2026-09-29). A line shows where; a
  red dashed box and a sentence under the list say when it cannot land (a graphic, still or template
  cannot join a Play-through folder), and nothing moves. While dragging, the list ends in a strip to
  drop at the end. A cue's `⋯` also moves it into another folder or out of its own; the last cue
  out takes the folder with it. The folder's `⋯` removes the folder and keeps its cues. A
  right-click on a row opens its `⋯`.
- **The selection** (`docs/CLIP_PLAYBACK_PLAN.md` §20.2) is for editing, never for airing: SPACE,
  TAKE and `0` act on the cursor row whatever is selected. Shift-click or Shift with Up or Down
  extends it from the cursor, Ctrl-click (Cmd-click on a Mac) adds or drops a row, Escape clears it.
  Dragging a selected row moves the whole selection in its order, as one write; a folder whose every
  cue is selected moves as a folder, beside another rather than inside it. A selected row's `⋯` acts
  on all of it: Move into, Take out, Duplicate (the copies land after the last of them and become
  the selection), and Remove, which asks with the count.
- **Copy, cut and paste**: Ctrl (Cmd) with C, X and V, whenever nothing is being typed and no text on
  the page is selected. A copy is new cues on the same graphic or file, with new ids and their own
  values, note and clip settings; a folder copied whole pastes as `… copy`. Cut dims the rows, and the
  paste moves them with their ids, so a cue on air stays on air; Escape keeps them where they are.
  A paste lands after the cursor's cue in its folder, last in a held folder, or at the end, refuses
  what a drop there would, works within one production, and becomes the selection. The clipboard is
  the page's own and is not saved.
- **Holding a header** (click it, or walk to it with the arrows) opens the folder's panel where a
  cue's editor would be: its name, **How it plays** (One by one, Play through, All together) with
  what that means in muted type, and the cues in it with where each airs. For Play through, **At the
  end** (As the last clip says, or Loop the folder) and **Plays on**, the channel and layer, layer
  10 on the clip channel unless set here. Play through is offered only in a production with a server
  cue, and only when the Bridge and server can play one file after another; Loop the folder needs
  NoaCG Bridge 0.6.0.
- **SPACE, TAKE and Out on a held header** act on the folder, in both Space modes, and a held key
  does it once. In the default Space mode PREVIEW shows the cue a folder starts with, or for One by
  one the cue its next press takes.
- **One by one steps** (owner, 2026-09-29; `docs/CLIP_PLAYBACK_PLAN.md` §20.1). Each press on the
  header takes the folder's next cue exactly as that cue's own Take would, and first takes the
  folder's graphics that are up off. **A clip or audio file is never stopped by a step**: it plays on
  until it ends, the next clip on its own slot replaces it, or Out. The button names what a press
  does: `⟳ TAKE` for the first cue, `⟳ NEXT` after it, `■ TAKE OFF` at the end when a graphic is up,
  `↺ FROM THE TOP` when only clips are; its tooltip names the cues. After the last cue the press
  takes the graphics off and goes back to the top, and the next press takes the first cue. A cue of
  the folder taken on its own moves the step to it; a cue already on air is never taken again by a
  step. Where the step stands is page memory (after a reload it is read off what is on air), and the
  rundown marks the cue it takes next `NEXT`. `0` or Out on the header takes every cue of
  the folder that is up off, clips included, and starts it again from the top; so does All out.
- **Play through** plays its clips one after another on its slot as one sequence the Bridge runs,
  round again with Loop the folder; taking a clip in it plays from that clip to the end. **All
  together** starts every cue in it with one Take, the server cues first and then the graphics, all
  of them at once so they land together, and says which did not go up and why, on the cue's own
  row. Out on the header takes all of it off, each clip with its own fade out, and nothing outside
  it.
- **All out is the panic control**, the header's button and the named verb `all-out` (no key) a
  hardware panel presses. It cuts everything this page has on air - graphics, clips, audio, a
  folder's Take or step still being sent - and whatever plays on a slot this rundown uses that no
  cue here can name: an unidentified item, which after a NoaCG Bridge restart is this page's own
  clip, or what replaced a cue's clip on the server. A layer the rundown does not use is never
  touched. Published, it is always enabled and also clears every graphic the server's heads say
  is on, so a graphic with no cue marker on this page cannot stay up; it reads Clearing… until
  the heads agree (playout-workflow-simplification AC-13).

## 3. Layout — phone

One column: header (name · mode · All out) → the two monitors side by side, small → the clip clock
while a server clip is on air (§2g) → the cue list (large touch rows) → the editor for the selected
cue → **a fixed bottom bar: ⟳ TAKE · » Next · ■ Out**. The monitors stay side by side on a phone: seeing preview and air together is the whole
point of the surface, and stacking them would put air below the fold.

**No visible scrollbar chrome on any pane, on any surface.** The desktop control area took over
the page's job and keeps a thin, dark bar where the page's own bar used to be; the cue list
scrolls without one. No horizontal scrollbar may ever appear — a surface
that scrolls sideways is a layout bug, not a scrolling affordance.

## 4. The cue rundown

**One line a row, 34px** (`docs/CLIP_PLAYBACK_PLAN.md` §6.2, built 2026-09-27), so about twenty
rows show at 1080p where two-line rows showed ten. Left to right: drag grip, number (`●` while on
air), the **kind icon** (`T` a graphic, `▶` a server clip, `♪` a server audio file; its accessible
name and tooltip say the kind and the graphic in words, "Lower third · Hairline", "Server clip ·
2-10"), the **bold label**, its marks (what a clip does at its end: `⟲` loops, `→` plays the next,
`⌀` clears, nothing for Hold; `✎` a cue with an operator note, the note in its tooltip and
accessible name; an amber `⚠` when a data source its graphic follows has a problem, the source
named in its tooltip, by the rule the header's Data chip uses), and a dim summary (a graphic's first words, "Alexandra Riva"; a server
item's own name). Cues of one graphic whose first words are the same show the values in which they differ instead, a
choice by its label ("Final, lower player"), and the graphic's name when nothing differs or that value is blank (`src/control/cueWords.ts`). Then, in the same place on every row so they read down the list: the ON AIR /
UP / PVW tag, the clip's length (a column only when the rundown has a server clip), the **slot**
(`L20`, or `2-10` for a server cue) and the `⋯`. What the old second line carried is moved, never
dropped - the kind and the graphic's name are the icon's, the note is the ✎'s, the layer is the
slot - and `e2e/playout-rail-width.spec.ts` holds that table. The summary gives way first, and a
name too long for the row ends in an ellipsis before its marks. Reorder, duplicate and delete
live behind the row's `⋯`, never as four permanent buttons that crush the name. A folder's header
is a row of its own on the same line, with its cues in under it (§2i). The one-line row
is the production page's (`.pd-rundown`). On a
phone a row keeps one line at a thumb's height (44px).

**A server clip's row says what the server says** (§2g, 2026-09-28). While it is on air its length
column counts down (`-0:09`), reading `0:00` once it holds its last frame; only that cell redraws.
`NEXT ON SERVER` marks a clip waiting behind another on its slot. `replaced on the server` marks a
cue whose slot something else took over, and the row leaves ON AIR. Above the rows,
`Unidentified item on 2-10` lists what plays on a slot this rundown uses when nothing says which
cue put it there: another client's take, or this page's own from before a Bridge restart. It is
never matched to a cue by its file name; taking a cue on that slot replaces it. After a reload a
clip this Bridge started finds its own row again.

**The list follows the air.** When a cue goes on air off-screen - a take from the keys, a
folder's All together, another operator - the list scrolls it into view. It holds still while the
operator is working in it: a row being dragged, a row's menu or the server picker open, focus in
the rundown, or for ten seconds after a hand scrolled it. Only the list scrolls, never the page.

- **Every cue carries its own field values.** The same lower third is a different person at cue
  2 and cue 7; that is what a cue IS.
- **The cue's title is editable here**, in the operator surface — mislabelling "Guest lower
  third" as "Host lower third" is a live-show mistake and must be fixable without leaving.
- Reorder is a DRAG, not arrow buttons.
- **THE RUNDOWN IS THE ONLY LIST** of what a production holds (owner decision 2026-08-17, on the
  layer list this replaced): every pool graphic is present in it, named and wearing its layer, so
  nothing about the production hides in a second list. Two rules keep that true rather than
  merely tidy, and both live in the row's `⋯`:
  - **Removing a graphic's LAST cue removes the graphic** (`model/shows.ts` removeShowCue), and
    the menu item says so before it is pressed. Otherwise a pool graphic with no cues appears
    nowhere and still ships in the published payload, still loading as an iframe on its own layer
    — an orphan the operator could neither see nor reach.
  - **"Remove graphic and its N cues"** is the one gesture for taking a graphic out of the
    production, offered only where it differs from the item above (2+ cues). Both removals take
    the graphic OFF AIR first: the output page follows the log, not the payload, so a live pool
    entry deleted from under it would keep rendering with nothing left able to stop it.
  A removal that destroys typed content asks twice — the pictures graphic carries the uploads
  themselves, so its wording names the count ("Also deletes 3 pictures. Confirm?").
- **A delete that takes something off air asks first** (#4924, `control/removalAir.ts`,
  `control/removalRun.ts`), in the status
  slot, naming what goes: a published graphic that is up and loses the cue that is on air or its last one
  (#5007), and a CasparCG, OBS, vMix or OGraf server cue that is up. So does a Take not answered yet ("may be on air"). The question
  takes no focus, so SPACE stays Take. The Out goes before the row does, and one that does not go
  through keeps the cue. A page that cannot read what is on air says so and sends no Out.
  A cue of that graphic that stays and was taken meanwhile is not taken off: no Out goes then.
- **Our own sample name asks once before it airs** (#5073, `control/sampleName.ts`, `control/samplePeople.ts`): a
  name nobody typed, equal to the design's own and on the catalog's list of made-up people. The row, the pin
  and the editor say so; the first Take viewers would see asks, on the page, the dock, Operate and the phone.
  Yes, or the same Take pressed again, sends it. A folder asks once for all it takes, a scene's Ready in its
  confirm. Agents are told in words. A panel's own buttons, scores and clocks never ask.
- **A click on a row's marks selects the row** (#5009), a folder's header too: only a row's buttons have
  another job. A lost click would leave SPACE on the row held before.
- **A cursor that moves by itself holds the press meant for the row before** (#5014, `control/heldRow.ts`): the
  held row or folder was removed elsewhere, or a removed row came back. A SPACE or TAKE within 0.7 s says so and
  does nothing; Out is never held, and picking a row ends the hold. With the removed row's graphic still up, the cursor goes to another cue of
  that graphic, so Out acts on what is on air. Else it goes to the first cue.
- **The page claims nothing about air before it has read it** (#5010, `control/airReading.ts`): opened on a
  published production it says "checking what is on air", and "cannot see what is on air" while offline, while
  the server does not answer, or after 10 s. Words only. A folder's line "Take: Opening, 3 of 3 on air" goes once
  none of that Take's cues is on air (`control/folderLine.ts`); one that names a failure stays.
- **A graphic on air says for how long** (#4925, `control/airSince.ts`), on its row where a clip shows its
  remaining time: since its last Take, by the server's clock and the Take's own row in the log, so every
  page says the same after a reload too. What the page cannot know it leaves out: a graphic up on this
  page only, one that took itself off and came back, and anything a server plays. PROGRAM's heading ends
  with this computer's time of day, where there is room.
- The rail's foot is how graphics GET IN: the library picker, `＋ New graphic for this
  production…`, `＋ Add pictures…`. Nothing else belongs there.
- **An empty rundown's line sits where the first row would** (2026-09-28): "No cues yet" is in
  from the rail edge by the list's own inset, not flush against it. The wizard's New production
  lands a first-time user on exactly this page, so it is their first look at Playout.
- **A first-time user gets a short tour** (#5178, `home/tourNotes.ts`, `home/FirstTour.tsx`): six cards beside
  the real controls, once per browser, when the first production has its first cue. It must never matter to a
  show on air: it takes no focus, covers nothing that sends to air, ends when something is on air that others
  see, hides while the page cannot read what is on air, and draws nothing if it fails. Setup, Show me around
  starts it again. Test runs write no first-visit note; `e2e/first-tour.spec.ts` writes its own.

## 5. Layers — an explicit number, not an ordering game

**A pool graphic carries a layer NUMBER the operator types** (CasparCG layers 1–100), edited
beside the graphic's content, where the decision is actually made.

**They are DISTINCT by construction.** Counting starts at 20 — the first graphic is 20, the next
21, the next 22 — because two graphics on one layer cover each other on air and there is no
reason to begin from a state the operator then has to repair. Most productions never touch the
number; one that wants a particular stack just types it.

This replaces derived-from-pool-order layers and the ↑/↓ reorder buttons, which made the layer
an accident of ordering.

**There is no layer LIST** (owner decision, 2026-08-17: *"you should just be able to change the
layer from the actual options … that would free more space for our rundown"*). A panel in the
rail's corner listed the same graphics the rundown already lists, to show a number the operator
edits beside the graphic's content anyway — so the rundown gets that room. Each row wears its
graphic's layer, and every job the list had is somewhere the operator was already looking:
removal in the row's `⋯` (§4), what is up in the ON AIR tags and the header's `· N layers`, the
paint order in the number itself.

A duplicate can still be typed deliberately, so **the surface says when one exists** rather than
letting it be discovered live: the editor flags it inline with a one-click move to the next free
number, and **every rundown row on the shared number wears a small sign of stacked sheets**, in the
same grey as every other number, naming its partner on hover. A shared layer is ordinary, so nothing
is amber until it matters (#4552): while a Take of the selected cue would replace another graphic that
is up on its layer, that row's number turns amber and one line by Take names it
(`src/control/layerMeeting.ts`). On a phone, which has no such line, the number says it alone.

**A layer holds one graphic, as on CasparCG** (#4554): a Take takes off whatever else is up on its
layer, in the same press, by its own Out (`layerPeers` and `withPeersOff` in
`src/control/ografOutcome.ts`). Nothing else takes a graphic off: a publish, a reload, a changed
layer number, Update and Next never do. Each OBS scene's link is its own set of layers, so a graphic
that also belongs somewhere the taken one does not air stays up, and the mark says so. PREVIEW draws
the picture the Take leaves. An operator page opened before this, and a controller exported before
it, still leave both up. The exported controller underlines the number and has no line by
Take. On the production page the row's number is also the door to the setting: pressing it selects
that cue, opens Advanced (unfolding the setup fields first), and puts the one-click move in front
with the focus on it.

**A logo stays, a photo is replaced** (#5423). The pictures of *Upload image* are cues of one graphic,
so each Take takes the one before it off. *Stays on when the next picture comes*, in the picture
cue's settings, gives that cue a picture graphic of its own on the first free layer above the photos
(`src/model/staysOn.ts`). Later uploads never go into it, and a new graphic of photos starts below it.
Unticked, it takes the photos' layer, so it is replaced again, except by a photo that is also in an
OBS scene the logo is not in; it keeps its picture, place and size.
Like a layer change, the tick is refused while that cue is on air and shares its graphic, and reaches
the outputs with the next publish.

**A server cue carries a CHANNEL as well** (2026-09-23, `docs/BRIDGE.md` §5). A template or clip
cued from the playout server's own library plays on a CasparCG channel AND layer, so its row wears
the full address the way the server writes it (`2-10`), and its editor puts a **Channel** pick
beside the layer box, choosing from the channels Settings -> Playout names. A pool graphic has no
channel pick: it plays inside the production's output page, which is on the graphics channel.

## 6. What is NOT here

- **No Rehearse mode.** Preview is local and always available, published or not: choosing a cue
  shows it, ▶/■ drive it, and none of that reaches air. A separate rehearsal mode was a second
  way to do what the surface already does, and the one mistake it could cause — believing you
  were rehearsing while you were live — disappears with it.
- No per-graphic card stack. The editor follows the SELECTION.
- **No layer list** — see §5. The rundown is the only list of what a production holds.

## 7. Publishing and the links live here

Rebuilt by `docs/work-specs/playout-workflow-simplification` (2026-10-07). **Publish** is the
header's one action before the first publish, **Publish changes** after it when a change the
outputs draw is waiting, and **Load on CasparCG** when CasparCG is switched on and its slot is
empty. The action slot keeps its width, so Setup and ■ All out never move.

**The Playout panel is about output.** A press on the status opens it: problems first, then each
renderer with its state and command path ("Check now" checks again without publishing), then
the browser source (the output URL, Copy, the Template file for hosts that cannot take a
link, and **One link per OBS scene**, which needs no Bridge), then **NoaCG Bridge**: the switches for
vMix, CasparCG and, once it is set up, OBS, each beside its name, with an (i) that says what they do; then the Bridge (Download and Pair when it is missing) and the slot
with Load and Unload. Turning CasparCG on never removes the browser source.

**The other links are in Setup › Links…**: the presenter link (private) and the
audience link with its readable name (public), each marked as such.

**Stop publishing is in the ⋯ right after the status** (#5031, `home/StopPublishing.tsx`), before the
action slot, whose reserved width would otherwise part the two. It is drawn once the production is
published. At 480 px and narrower it gives way to a due action such as Publish changes, and Home's
card still has it. It always asks, naming what is on air and what stops working, and a yes takes
the graphics off air, waits for an open output and stops (#5041, docs/CLOUD_PLAYOUT.md). The question hangs from the
header, takes no focus and covers neither Take, Out nor All out. The links persist
(`control_show_identity`, migration 0040), so the next publish has the same ones.

## 7b. The live card and its ⚡ actions, in the operator's words

**One card per graphic, under the monitors** (#4685, `LiveCard.tsx`): its state in words with Play and
Out at the left, a line per team or player with name, figure, −/+ and its actions, and the rest beside
them. A pinned graphic's card stays whatever is selected, in pin order; the selected cue's graphic has
one after them. **Pin** in a rundown row's ⋯ menu pins the cue, and its graphic's live controls where it
has any, in one write; a graphic without them is a chip in the strip above. Buttons are greyed off air
and keep their places, and Play and Out never share one spot, so a second press on either changes nothing.
After Unpin a quick next press in the same place does nothing (`strayPress.ts`), because the card below
has moved up under the pointer. **Edit buttons** opens the arranger under the card, which stays usable.
The exported control page draws the same card, laid out at export (`export/controllerCards.ts`,
`control/controllerCardsPageJs.ts`), without Pin and Edit buttons: both are fixed in a package. It also
says what it cannot know, such as "Not answered yet" after a Take whose answer never came.

Two of its controls were unreadable to their first real operator (acceptance pass, 2026-08-06),
so both explain themselves ON the surface — a control that needs a document read to be understood
is a control that will not be used.

- **The ⚡ buttons fire the graphic's own beats on the layer that is on air, immediately.** They
  are not cue verbs: nothing here waits for a Take, and with another cue of the graphic selected
  they act on the one on air, in the exported controller's editor too (#1727). Where a beat needs data it carries values
  from the cue on air, so the field is typed there first — and each button's tooltip names
  that field by its OPERATOR TITLE, never as `f7`. That is what makes an action like the quiz's
  **Show audience result** legible: it airs the "Audience results" field you typed (a
  hidden holder like "34 | 52 | 9 | 5"), painted as a chip on each answer row. The percentages
  are DATA the whole time; the state is only what shows them.
- **« Back and ⟲ Reset are the snaps** (#2181, replacing the "Snap to state…" recovery list,
  whose "Back to start" only ever took a graphic off air and whose state entries never went back
  a step). « Back sits beside » Next on the verb bar and moves the live graphic one step back:
  the step before the current one on the route a snap replays (`controlModel.ts backTarget`; the
  previous waypoint on the walk, the shortest authored way in for a branch). ⟲ Reset, on the card, puts it on its first step, still on air
  (`resetTarget`). Both move the main group only: a parallel group such as a match clock keeps
  where it is. Both jump with NO animation and ride with a re-send
  of the on-air cue's values, because recovery is two operations (`docs/STATE_MACHINE_SCHEMA.md`:
  reset the visual state and reset the data are never conflated, and a lone snap replays
  intermediate states with suppressed callbacks, so call-painted looks need the trailing data
  write). They are also what to press when air and the dashboard have got out of step.
- **Sections** come from `controlModel.ts arrangeControls`, the author's own
  `machine.controls` metadata, grouped identically by both deployments.

**A PRODUCTION MAY ARRANGE THE ACTIONS, and only the actions.** The control profile's ARRANGE half
(`docs/CONTROL_PANEL_ANY_GRAPHIC.md` §6b) orders, renames, pins and hides the ⚡ controls per
pool graphic: a pinned control sits above a hairline at the top, the rest keep their author's
sections under it, and a hidden one goes behind one collapsed **More** — behind, not gone, because
the machine still accepts it and an operator who needs it mid-show must not have to go back to the
authoring panel. One function decides it for both deployments (`arrangeControls`), and the
exported controller reads the answer BAKED AT EXPORT rather than re-deriving it, because an
arrangement is authored state that cannot change while a package is offline. Nothing about a press
changes: the declaration still carries the payload, and the same table still greys the button, so a
hidden control is guarded exactly as a shown one is. **Edit buttons** on the card is where it is authored, and deleting the profile is one action that restores the
generated panel everywhere.

**The field bands are NOT arrangeable, deliberately.** §2e's grouping stays DERIVED from the field
titles, on the owner's 2026-08-21 rule and its own next sentence — *"we have no idea what kinds of
graphics we will have in the future"*. ARRANGE is keyed by control id and has no vocabulary for a
field at all, which is what keeps that true by construction rather than by agreement. A production
that wants its fields in a different order has found a request about the GRAPHIC, not about the
show.

## 7c. The ± live numbers: the one data write that airs immediately

On the same card as the ⚡ actions, same doctrine, opposite direction: the ⚡ buttons are STATE that carries
data, these are DATA with no state at all. One press bumps a `number` field on the live graphic
— a score, a goal total, a stock count — as a **PARTIAL update carrying just that field**,
mirrored into the edited cue so the cue and the air never drift. Partial is the load-bearing
word: ✎ Update sends the cue's whole value set, so riding it would also publish every other
staged edit, and a score bump must never air a half-typed name. Receivers write exactly the
fields a message carries and the logs merge partial data, so recovery replays it correctly
(`docs/CONTROL_LAYER.md`).

Three derivation rules, all template-driven (no category is ever consulted):

- Any graphic with an operator-visible `number` field gets the pair (scoreboards, podium
  boards, goal meters) with no per-graphic code.
- A number field an ⚡ event carries as PAYLOAD is excluded (the podium's spotlight index, a
  focused row): it is set by its own action, and a second road to it would air a value without
  the state that gives it meaning. A field an ⚡ event ADJUSTS (a scoreboard's goal moving that
  side's score by one, `docs/CONTROL_LAYER.md`) is NOT excluded: the goal is the road a score
  normally takes and the stepper is its correction - a disallowed goal comes off here, and the
  next goal counts from the corrected figure.
- The buttons enable only while the edited cue is the one on air — the same legality wording as
  the ⚡ buttons ("Take the cue first").

**Both deployments carry it**: `ProductionPage` and the EXPORTED production controller, the
fallback a show drops to when the network dies. The exported page has no separate block: it is a second renderer
under the one-control doctrine, so its number field's own −/+ pair IS the block — same partial,
same exclusion, and the same "only while the edited cue is the one on air", greying off air with
"This cue is not on air. Take it first." and carrying the *act on air* mark beside the field's
name. It briefly staged off air instead, which is the one thing this control must never do: a
second meaning with no feedback at all, where the figure moved on screen and nothing said it had
not aired. An excluded (⚡ payload) field's pair is never greyed — it stages at all times, and
greying it would strand the only stepper that field has.

Two things follow from that on the exported page, and both were wrong before it carried the
rule: EDITING A FIELD STAGES (it used to push the whole value set on every keystroke of a live
cue, so a name reached air letter by letter, while the editor's own header promised "changes
push live on ✎ Update"), and a cue that is on both streams shows the STAGED version on PVW while
PGM keeps what is aired.

**A BOUND FIELD TAKES THE OTHER ROAD** (2026-09-16, `docs/PRODUCTION_DATA_PLAN.md` §2.9). When the
production has bound a field to its data tree, the figure is not that graphic's to own: it is one
shared value several graphics follow. So on the production page a ± press - and an ⚡ event's
`adjust` on the same field - patches the tree instead of writing the field, and every graphic bound
to that path follows through the diff production data already had. Three things follow:

- the press counts from the TREE, never from the wire or the cue, because a feed may have moved the
  value since either was written;
- nothing is mirrored into the cue, since a bound field is never a
  cue value (§2.7) - which is also why the box reads out with its path instead of editing;
- an event whose every moved field is bound fires BARE, and its figures arrive as the tree's own
  update rows.

**The EXPORTED controller is untouched by that**, and deliberately: it carries no tree and no
bindings, so its field stepper is the field stepper described above
(`docs/CONTROL_PANEL_ANY_GRAPHIC.md` §6f, the owner's 2026-09-15 boundary ruling). An unbound field
is unchanged on both.

Pinned by `e2e/production-controls.spec.ts`: "± LIVE NUMBERS bumps a figure on air" for the
production page, and "± LIVE NUMBERS on the EXPORTED controller" for the package — that one reads
the rows off the relay and asserts the PAYLOAD SHAPE, because what an exported surface puts on
the wire is the contract, and a screen that looks right can still ship the wrong payload.

## 7d. COMBINED controls — removed 2026-10-02

A combined control was a production-made button of ordered steps, with an optional wait and a
per-press tick on each, drawn on the in-app page and the hosted control page (retired 2026-11). The owner ruled on 2026-10-02 to
keep playout extremely simple and remove it if that was safe: a read-only count found no stored
production using one, and no shipped pack, example or walk did either
(`docs/research/control-surfaces-review-2026-10-02/README.md` §5). The composer, the button, the
send path and the hosted control page's half are gone. A stored profile that still carries a `combine`
list opens normally and ignores it; ARRANGE (pin, rename, hide) is unchanged. One press airing
several cues is a folder's **All together** (§2i).

## 8. Built to grow (interactive graphics)

The area under the monitors is deliberately not full. Interactive graphics — polls, Q&A, chat
highlights, audience questions — bring operator actions that are not "play this cue": approve a
question, push a poll result, promote a message. Those arrive as **modules under the verb bar,
scoped to the selected graphic**, alongside the state machine's own event buttons (which already
work this way — "graphic-specific actions travel with the graphic").

An **incoming feed** lands in the same region: a module that shows what viewers sent and puts
approved items into a cue. The audience plane that feeds it is built (the `/join` page and the
production's Audience workspace - `docs/INTERACTIVE_PLAYOUT_PLAN.md` Phases 5-6); the standalone
showchat surface lives at `src/showchat/`. Keep the region's height flexible and its contents
graphic-scoped; do not fill it with chrome.

## 8a. The interactive blueprints — what §8's modules actually look like

Four approved mockups landed 2026-08-09 and no doc referenced them, so they are named here.
Read them before building anything in the §8 region; the vocabulary is binding, the pixel detail
is not (the two quiz frames already disagree over field numbering and whether the actions sit in
one row or a two-column block — treat that as drawing, not as contract).

| File | What it specifies |
|---|---|
| `playout-control-panel-blueprint-vision.png` | The whole picture: the dashboard unchanged, plus the FOUR other operator views and the data-flow between them. |
| `playout-control-panel-quiz-example.png` | The quiz cue's field editor + its ⚡ ACTIONS block. |
| `playout-control-panel-poll-example.png` | The live-vote cue: Poll / Results / Chat tabs, per-option vote counts, a CONTROLS column, live chat beside it. |
| `playout-control-panel-audience-question-example.png` | The Q&A cue: original submission vs BROADCAST VERSION, approve / reject / edit, and a questions queue. |

**The founding rule, in the owner's words on the vision frame:** *"Your current playout view stays
the core. We add power underneath and to the side, not on top of it. We don't break what works.
We extend it."* And, on the flow diagram: *"Nothing bypasses the operator. Everything becomes a
cue."* Both restate contracts this doc already holds (§1, and the staged-vs-take rule) — which is
the useful signal: the blueprints are an EXTENSION of this surface, not a redesign of it.

The four other operator views it names — Data Hub, Audience Inbox, Public Participation Page,
Presenter View — are `docs/INTERACTIVE_PLAYOUT_PLAN.md`'s planes, largely shipped
(`ProductionDataWorkspace`, `ProductionAudienceWorkspace`, `/join`, the presenter view). Nothing
here asks for a new plane; it asks for the CUE EDITOR to show the right controls per graphic type.

### Two places the blueprints and the shipped contracts disagreed — DECIDED 2026-08-09

Both were decisions rather than defects, so they went to the owner. The rulings:

1. **The graphic's STATE: the blueprint's PLACEMENT, §7b's SEMANTICS.** The quiz frames put a
   `QUIZ STATE` dropdown (reading "Waiting for contestant", "Question card") in the field editor
   beside F0–F6, where §7b says in as many words that *"Snap to state… is the RECOVERY picker, not
   a way to drive a graphic"*.
   **Ruled:** show the state where the blueprint puts it — a labelled row in the field editor, in
   the author's words — but jumping to one stays a RECOVERY action and is labelled as such.
   **Why the drawing does not win outright:** driving by picking from a list skips the arrows, and
   the structural guard is the model's central claim — after `lock` there is no `select` arrow, so
   a late pick is *impossible* rather than refused (`docs/STATE_MACHINE_SCHEMA.md` §3). A free
   dropdown would make that guard cosmetic, and the ⚡ buttons' greying would stop being the whole
   truth about what can happen. Normal driving remains the ⚡ actions and » Next.
2. **A per-play TIMER value: NO second clock.** The quiz frames carry a `TIMER (SEC)` stepper as
   an operator field; the state model says a timer transition's delay is authored data ON THE
   ARROW, and the timer types decline a per-play field in their own files.
   **Ruled:** the arrow stays authoritative, and the real need behind the drawing is answered
   instead — **an armed timer must be VISIBLE**. The live vote closed itself after 20 s with
   nothing on any operator surface saying it would, which was the actual complaint
   (`CONTROL_PANEL_PARITY.md` §5.5); that window was removed in #2333, so only the operator's
   "Close voting" ends a vote. Visibility for the remaining timers is not built yet — it is the
   open item those sections now point at.
