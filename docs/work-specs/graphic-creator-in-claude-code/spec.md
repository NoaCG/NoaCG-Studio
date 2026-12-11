# Graphic creator in Claude Code: see, tune and save without leaving the agent

Status: agreed by the owner on 2026-12-11 (`work.json`).

## Why

A person with the public `noacg` plugin and `@noacg/cli` 0.12.4 can ask a coding agent for a
broadcast graphic and have it saved to their library in about a minute and a half. The agent sees
its work through `validate --screenshots`. The person sees nothing until the graphic is in the
studio. They cannot watch it play, nudge a colour or a size, or point at the thing they want
changed. Fine-tuning therefore happens in the studio editor, which is not easy enough to rely on.

## Goal

Make, see, fine-tune and save a graphic inside the agent session:

1. The graphic plays live beside the conversation while it is being made.
2. The person tunes what already exists (colour, size, spacing, speed) with direct controls that
   write to the package files, with no agent turn per nudge.
3. The person points at an element and describes any other change; the agent makes it.
4. `noacg save` delivers what the preview showed.

It works for anyone with the public plugin, in the Claude desktop app, the plain terminal and
Codex, and uses only what those hosts already offer.

## Non-goals

- An editor. No layers, timeline, drag to move or property inspector. The preview page has three
  jobs: play, tune existing values, mark a selection. Anything else is a request to the agent.
- The NoaCG studio in the loop. Nothing here opens it before the save.
- A host-specific panel (an MCP Apps panel, a Claude Code mod, an inline chat widget).
- A hosted preview service, an account, or a model call. The preview is local and offline.
- A new MCP verb. The MCP schema is at its size ceiling (`docs/AGENT_CLI.md`, the `fonts` row).
- New graphic capabilities. The contract is unchanged by this work.
- Building or designing the advanced tier (WebGL, 3D libraries) before the showcase shows a gap.

## What was tested (2026-12-11, Claude desktop app, Code tab, Claude Code 2.1.3xx)

A throwaway probe, about 60 lines of Node and a 70 line page, against a package the published CLI
scaffolded. It is not kept. Observed:

| Question | Result |
|---|---|
| Can the agent open a local page in the browser pane? | Yes. One tool call on `http://127.0.0.1:<port>/`, no config file. The person sees and clicks in the same pane. |
| Does the package play from a plain static server? | Yes. Its HTML exposes `play()`, `stop()`, `update(json)` and `next()`. |
| Does the package's own control panel work beside it? | Yes. `controlpanel.html`, in a frame on the same page, reported `connected: spx-control-probe_lower_third` and showed the fields with Play, Stop, Update and Next. |
| Can a slider write straight to the file? | Yes. A colour picker and a slider built from `:root` rewrote `--accent` and `--scale` in `css/template.css`. |
| Does an agent edit reach the page? | Yes. A file change reloaded the frame through server-sent events in under a second, on air state kept. |
| Can the agent learn what the person clicked? | Yes. The click was stored by the server and read back with one HTTP GET (`{"selector":"#f0","text":"Anna Virtanen",...}`). No browser tool is needed. |
| Inline chat widgets | Desktop app only. A click can only put text in the message box, which the person then sends. A widget cannot write files and the agent cannot read its state. |
| Clickable choices | Claude Code's question tool works in the terminal and the desktop app. Codex has no guaranteed equivalent. |
| Mods | Draw a band and a pane from a small element set (text, buttons, inputs, images) in the terminal and desktop app only. They cannot host a live web page. |
| Does `validate` fence the default contract? | No. A copy of the probe graphic with a WebGL canvas, `const` and an arrow function passed with 0 errors, 0 warnings and "Renders on every supported playout engine". |

## Earlier attempts

- `cli/plugin-preview/` and `docs/work-specs/codex-graphic-preview/`: a preview panel for Codex
  built on MCP Apps. Phase 1 passed on 2026-10-18. Phase 2 has waited since then on a rendered
  check inside the real Codex desktop host. The lesson taken here: a panel protocol ties the
  feature to one host and to that host's verification, while a plain local page works wherever
  there is a browser. This spec replaces that plan. Its containment rules are reused; its region
  mode, view ids and digest refusals are not.
- `cli/plugin-guide/` and `docs/work-specs/guided-mod/`: a mod showing package state above the
  prompt. Built and checked, never tried by the owner, never published, and no with/without run
  exists. `docs/research/agent-toolkit-2026-10-03.md` section 6 said "no mod now" and "it must
  work with mods disabled". That verdict holds, for a stronger reason: a mod cannot show the
  graphic playing and the browser pane can. The 2026-10-11 research note named in the brief is
  no longer on disk (`C:\Users\ahonemi\.claude\plans\` does not exist).

## Key decisions

Owner requirements from the brief are marked O. Choices derived here are marked D.

1. O: everything happens in the agent session; the studio is not in the loop.
2. O: no editor built from scratch; lean on the host.
3. O: usable by anyone with the public plugin.
4. D: **`noacg preview <dir>` is a plain loopback web page served by the CLI.** No bridge, no
   headless browser, no account, no network. It starts in about a second and works offline. In
   the desktop app the agent opens the URL in the browser pane. In a terminal `--open` opens the
   person's browser. Codex gets the same URL. One page, every host. Terminal verb only.
5. D: **The page plays the package's own HTML**, the same file SPX and CasparCG play.
6. D: **Operator inputs and buttons are the package's own generated `controlpanel.html`**,
   shown in a frame beside the graphic. The CLI gains no control code. Two reasons: the panel is
   written by the deployment the graphic will be saved into, so it cannot drift from it, and
   `cli/` imports nothing from `src/`, a boundary its licence depends on (`docs/AGENT_CLI.md`,
   "The split is clean"). The panel is rewritten by `validate`. When the sources changed after
   the last check, the page says the controls are from the last check.
7. D: **Tune controls are read from the stylesheet's first `:root` block** and typed by value:
   a colour becomes a picker that keeps its alpha, a plain number or a single length or time
   becomes a slider with a number box, anything else is shown as text for the agent to change.
   The label is the comment after the declaration, as scaffolds already write it. Motion speed
   is the `speed` number of the animation data, offered once the package has that data. The
   reader and writer are a small module in the CLI; a test in this repository holds its reading
   equal to the studio's `listCssVariables` on the catalog's stylesheets.
8. D: **A control writes only the value of a declaration that already exists.** The change shows
   at once in the frame and lands in the file when the control is released. Undo steps back
   through the changes made in this preview. The second opinion preferred an explicit Keep
   button; it is not taken, because a preview that differs from the files on disk is the worse
   failure when the agent validates and saves.
9. D: **Sliders adjust what exists; the agent creates what does not.** "Give me a control for
   the gap between the lines" is a normal request: the agent lifts the value into `:root` with a
   comment and the control appears on reload. The contract guarantees only the colour roles,
   the font, `--scale` and `--type-scale` (`references/contract.md`, style contract), so the
   skill tells the agent to expose the handful of values a person would want to tune.
10. D: **`noacg preview status <dir> --json` is how the agent learns what the person did**: the
    marked element (selector, text, the field it shows), the values tuned since the last read
    (name, from, to), field values and the on air state. It is one local HTTP read, so it works
    in every host. The person clicks, then says "make this bolder" in the chat as usual.
11. D: **The write route and the graphic do not share an origin.** The page and its write route
    are on one loopback port; the graphic and the control panel are served read-only from a
    second. Graphic code cannot reach the write route, and its frame cannot reach the network.
12. D: **Teaching lives in a reference file** the skill reads only when a preview is wanted, so
    a session that is not making a graphic pays nothing more (`docs/AGENT_CLI.md`, "What a
    session pays").
13. O: **Choices in chat stay opt-in** (owner, 2026-12-11). Owner decision D1 of 2026-10-02 says
    the default loop has no design step (`docs/AGENT_CLI.md`, "Design"), and offering directions
    or palettes before the first graphic would add one. D1 stands: the first graphic arrives fast
    and is now visible, so the person reacts to it. Clickable choices come after that, when the
    person asks for options, through the host's question tool or a numbered list.
14. D: **The advanced tier waits for evidence.** The showcase comes first. What is already
    known feeds it: nothing in `validate` names canvas, WebGL, video or 3D transforms; the real
    walls for a 3D library are the 512 KB code cap, the absence of any frame-rate check, engine
    verdicts that are text scans by Chromium version, and the editability check.

## Acceptance criteria

### AC-1: The graphic plays in a local preview

`noacg preview <dir>` prints a loopback URL in under 3 seconds with the network unplugged and no
key stored. The page shows the graphic at its authored size, scaled to fit, over a checker, a
video-like plate or a colour, with the package's control panel beside it. Play, Update, Next,
Stop and each custom button drive the graphic, and the panel shows the state it is in.

Layer: Node tests for the server (offline tier); a browser check of the page that needs a
Chromium and no bridge, and skips with a message when no browser is found.

### AC-2: An edit shows without a restart

Changing any source file of the package refreshes the frame within one second. Field values, the
ground and the on air state survive the refresh. After `validate` rewrites the package the panel
refreshes too. When the sources are newer than the last check the page says so.

Layer: the browser check.

### AC-3: Existing values are tuned directly

Every custom property of the first `:root` block appears as the control its value calls for
(decision 7). Moving a control changes the playing graphic at once and the file on release. Only
that declaration's value changes; every other byte of the file is the same, and a colour keeps
its alpha. Undo restores the previous value in the file. A variable the agent adds appears after
the reload with no restart. Motion speed behaves the same once the package has animation data.

Layer: Node tests for reading and write-back (round trip on the catalog's stylesheets, parity
with the studio's reader); the browser check for the live change.

### AC-4: The agent can read what the person did

Clicking an element marks it with an outline that stays on it through a resize. `noacg preview
status <dir> --json` returns the marked element, the values tuned since the last read, the field
values and the on air state. A second `noacg preview` of the same folder reuses the running
server and prints the same URL.

Layer: Node tests; the browser check for the outline.

### AC-5: The local server cannot be turned against the person

Both ports bind to loopback only and refuse a foreign `Host` or `Origin`. A write needs the
token minted for that run. A write can replace the value of an existing `:root` variable or the
motion speed and nothing else; a value outside the grammar for its type is refused. Files are
served from the package folder only: traversal, symlinks and hidden paths are refused. No file
is ever created. The graphic's frame cannot reach the network or the write route.

Layer: Node tests, one per refusal.

### AC-6: The skill teaches the loop on every host

A reference file tells the agent: start the preview once the package exists; open it in the
browser pane when the host has one, else pass `--open`; read `preview status` before acting on
"this" or "here"; expose the values worth tuning in `:root`; validate again before save when
values were tuned; offer options as clickable choices only when the person asks for them. The
skill names the reference in one line. `docs/AGENT_CLI.md`, `cli/README.md` and the changelog
name the command.

Layer: the skill generator's check; a fresh-user run on a clean Claude Code config with the
plugin and the CLI under test, timed from one sentence to a playing preview; one terminal run
and one Codex run recorded as observed, with what each lacked.

### AC-7: The whole loop, seen

In the Claude desktop app, with the plugin and the CLI under test, in a folder outside this
repository:

1. a one-sentence request leads to the graphic playing in the browser pane;
2. a slider change is in `css/template.css`;
3. a structural change asked for by pointing at an element (for example a second line or a logo
   slot) appears in the preview without a restart;
4. `noacg save` passes, and the on air frame of the saved graphic matches the preview's frame
   for the same field values.

Layer: an observed walk, receipt in `evidence/`, naming versions, what was run and what each
step showed. The frame match is a pixel comparison at 1920 by 1080 with its threshold stated.

### AC-8: A showcase within today's contract

Three graphics made entirely through this loop, chosen to press on "impressive": a continuous
loop, depth through CSS 3D transforms, and a multi-step sequence with custom operator buttons.
SVG, clip-path and hand-written 2D canvas are in bounds. Each passes `validate` and each has a
measured frame rate on the bench machine. A findings note lists every wall that was hit, with
the evidence, and what would have needed WebGL or a library. The owner's verdict on how they
look is recorded separately from the checks.

Layer: `validate` and `record` output per graphic; the findings note.

### AC-9: The advanced tier, only if the showcase shows a gap

If AC-8 names a real gap, a design note answers: what the tier admits, how a graphic declares
it, how `validate` detects it and names the playout setups it works in, what frame-rate and
engine checks it needs, and how the default contract is fenced so a default graphic stays
playable everywhere. It ends with a recommendation the owner can accept or reject. If AC-8
names no gap, this criterion closes with that finding.

Layer: the note, reviewed by a session that did not write it.

## Phases

Each phase is one pull request through the merge queue, checked before the next starts.

1. **Preview** (AC-1, AC-2, the serving half of AC-5): the command, the two ports, the page,
   the embedded panel, reload. This alone ends the blindness.
2. **Tune** (AC-3, the writing half of AC-5): controls from `:root`, write-back, undo, speed.
3. **Point and teach** (AC-4, AC-6, AC-7): selection, `preview status`, the reference file, the
   docs, the CLI release, the fresh-user runs and the observed walk.
4. **Showcase** (AC-8).
5. **Advanced tier design** (AC-9), conditional.

Phases 1 to 3 are the first shipped slice. The owner decides after phase 3 whether 4 and 5 go
ahead as written. When phase 3 has shipped, `cli/plugin-preview/` and its plan are proposed for
removal.

## Risks

- **The page grows into an editor.** Held by the non-goals: three jobs, and everything else goes
  to the agent.
- **Fewer sliders than hoped.** Only the style contract's variables are guaranteed. Decision 9
  is the answer; the showcase will show whether it is enough.
- **Free-form values.** An agent may write `clamp()`, a shorthand or a font stack. Those show as
  text and are changed through the agent.
- **Three writers.** The person's controls, the agent's edits and `validate`, which rewrites
  sources. A write re-reads the file and replaces one declaration, so it cannot overwrite an
  edit made a moment earlier, and the tuned values are in `preview status` for the agent to read.
- **A current Chromium is not an old playout engine.** The preview shows how it looks, not that
  it plays everywhere. Engine compatibility stays the job of `validate`; the page never calls a
  graphic checked.
- **A stale panel.** After the agent changes fields or buttons, the panel is the old one until
  the next `validate`. The page says so, and the skill's loop already validates after edits.

## Found on the way

`validate` reports "Renders on every supported playout engine" for a graphic that uses WebGL.
That is a gap in today's check whatever happens to the advanced tier, and is proposed as its own
issue.

## Phase notes

### After phase 1 (Preview)

Built: `noacg preview <dir>` and `noacg preview stop <dir>` (`cli/src/commands/preview.ts`,
`cli/src/preview/`), tests in `cli/test/preview.test.mjs` and one bridge walk with a real
scaffold in `cli/test/smoke.test.mjs`.

What phase 2 must allow for:

- The page and the package are two origins on purpose. The write route belongs on the page's
  port. The graphic's origin is already refused there by the Origin check, and a test holds that.
  The page does not hold the stop token today; a write route needs its own secret in the page's
  HTML, which the graphic cannot read across origins.
- The graphic frame is replaced on every edit, and the panel replays values and state into the
  new document. A slider that writes the file therefore gets its reload for free. A drag needs a
  live value before the write: send it to the frame with `postMessage` and have a script the
  content server adds to the served copy of the graphic page apply it. The package on disk stays
  untouched.
- The watcher announces a file once per real change (size and time), not once per event. A write
  from the page arrives the same way as an edit from outside, so the page needs no second path.
- "Edited since last check" compares source times with the manifest's. A slider write sets it,
  and only `validate` clears it, which is what AC-3 asks for.
- The mark allows two seconds between the manifest and a source, because scaffold writes them
  together. A slider write that soon after a `validate` would not set the mark. Phase 2 has to
  close that, for example by having the page set the mark itself when it writes.
- A preview that fails to start says only "run it with --foreground to see why". If phase 2
  adds ways to fail at startup, the child should hand its reason to the command that started it.
- The panel is generated at the last `validate`. A field the agent adds shows in the graphic at
  once and in the panel after the next check. The mark says so; nothing else does yet.

Decisions made while building:

- The preview answers the panel's `/relay/ping` with "no", and lets the framed graphic use
  `unload` and `autoplay`, as it can on air. Without them the console shows refusals that read
  like faults in the graphic.
- `--port 0` takes any free port. The default pair is 4310 and 4311, with a free pair when taken.
- Stopping is by token, from the command. The page has no stop button: closing the page is not a
  reason to stop a preview another window may be showing.

Not checked: Safari and Firefox (the browser pane and the tests are Chromium); a symlink refusal
on Windows, where making one needs a privilege (the test runs on Linux and macOS).

### After phase 2 (Tune)

Built: the Tune tab (`cli/src/preview/page.ts`), the reader and writer (`cli/src/preview/tune.ts`),
the write route and Undo (`cli/src/preview/server.ts`), and the lines the preview adds to the
graphic's page as it serves it (`cli/src/preview/frame.ts`). Tests: `cli/test/preview.test.mjs`,
`scripts/preview-tune-parity.test.mjs`, and a tuned value followed by `validate` in the bridge
walk of `cli/test/smoke.test.mjs`.

How it differs from the decisions above, and why:

- A value written from the page does not reload the graphic. The frame already shows it (the
  page sent it while the control moved), and a reload would replay the entrance on every nudge.
  An edit from outside still reloads, and the reloaded graphic reads the tuned file.
- Undo is kept by the server, not the page, so it survives a page reload and works from a
  second window. It steps back only while the file still holds what the preview wrote.
- Controls and Tune are two tabs in one place. The graphic stays in view above both. A narrow
  pane has no room for both at once, and one layout is one thing to verify.
- The parity test compares the two readers on the `:root` block every catalog design is built
  with (`rootVarsCss`), for each style family's tokens, and on hand-written shapes: 30
  stylesheets and over 300 declarations. It does not assemble all 500 catalog designs, which
  needs a browser and belongs to the factory tier.
- A tuned value sets "Edited since last check" at once, which closes the two-second gap noted
  after phase 1.

What phase 3 must allow for:

- `frame.ts` is where the graphic's side of the preview lives: the click mark and the outline
  belong there, reporting to the page with `postMessage` to the page's origin only. The page
  then tells the server, with the same secret a tune write presents.
- The server already holds what `preview status` has to return for tuned values: `history` has
  name, from and to. Status must not empty it, since Undo reads it. Keep a separate mark of how
  far the agent has read.
- Field values and the on air state live in the graphic's frame and in the panel's storage,
  neither of which the server can read. The frame has to report them.

Not checked: a stylesheet other than `css/template.css` (a package that keeps its contract
elsewhere gets an empty Tune tab); touch input on the sliders.

### After phase 3 (Point and teach)

Built: the click selection and its outline in the lines the preview adds to the graphic's page
(`cli/src/preview/frame.ts`), the report route and `GET /status` (`cli/src/preview/server.ts`),
`noacg preview status <dir> [--json]` (`cli/src/commands/preview.ts`), the reference file
`cli/skill/noacg-graphic/references/preview.md` with its line in the skill, and `noacg docs
preview`. Tests: `cli/test/preview.test.mjs` and the bridge walk in `cli/test/smoke.test.mjs`.
The walk and the fresh-agent runs are in `evidence/phase-3-walk.md`.

How it differs from the decisions above, and why:

- The page and the status say "Selected" and `selected`, where the criteria say "marked". It is
  the word a person uses for what they clicked.
- The selection is kept by the server, so it survives the reload that follows every edit. There
  is one selection for the preview, not one per window: only a click changes it, and every open
  page draws it. Clicking the element again, clicking empty ground or the chip in the page's
  header clears it. The status says how long ago it was made, because it stays until cleared.
- Reading the status empties its `tuned` list: it means "since you last read". Undo keeps its
  own history, so a status read never changes what Undo steps back to.
- The field values and the on air state come from the page. With no page open the status says
  so (`open: 0`) and leaves them `null` rather than guessing.
- The skill starts the preview whenever a person is at the session, without being asked. A
  person who has to ask for the preview has already waited for a screenshot.
- The skill and the command ship in one release (0.13.0). The plugin's skill names `noacg
  preview`, so a plugin that updated before the CLI did would send its reader to a command they
  do not have.

What an independent review of phases 2 and 3 found, and what was done (it reproduced each one
before reporting it):

- Two open pages overwrote each other's selection and field values in the status. Fixed as
  above; what the graphic shows is now kept per page and reported as the page the person last
  clicked in has it. `--open` on a preview that a page already shows opens no second tab.
- A variable the stylesheet declares again (a second `:root`, a media query, another rule)
  previewed a value while held that the file did not then produce. Such a name now gets no
  control and no write. The contract is the first `:root` rule at the top level, so one inside a
  media query no longer hides it. Decision 8's "worse failure" was reachable; it is closed for
  these shapes and held by tests.
- The graphic's frame could send the whole page elsewhere, open a window, or register a service
  worker, all on the click the preview itself asks for, which AC-5 says it cannot. Both frames
  are now sandboxed (scripts and their own origin, nothing else) and the package's port refuses
  a service worker's script. A browser test holds a graphic that tries all three.
- A comment quoting the animation data's opening hid the speed control or was rewritten in its
  place; a string holding a brace moved the end of `:root`; a file in another encoding was
  damaged by its first write; a key held down on a slider lost steps; a typed number was
  rounded; a loose `rgb()` was accepted as a colour; one slow answer made the command forget a
  live server. All fixed, each with a test.
- The reference file was wrong in six places (which colours get a picker, when the speed slider
  exists, the default ground, what `fields` holds, that a status read empties `tuned`, counts in
  `:root`). Corrected.

Left as it is: a status read empties `tuned` before the answer is known to have arrived, so a
read that times out loses it. The round trip is still tested on the block every catalog design
is built with, not on all the designs.

Against the criteria:

- AC-4 holds, with tests, for one page and for two. AC-6 holds: the reference, the skill line, the docs, one fresh
  Claude Code run and one fresh Codex run, both headless. Neither run was on a clean
  configuration: both used the owner's sign-in, which a clean one would lack.
- AC-7 steps 1 to 3 were walked in the desktop app's browser pane by the session that wrote the
  skill, not by a fresh one. Step 4's frame match was measured between the preview page and the
  package's own on air frame. `noacg save` itself was not run: the CLI was not signed in, and
  signing in is the owner's to approve.

Not checked: a fresh desktop-app session from one sentence (the owner's first try is that run);
`noacg save` of a graphic made this way; a host other than Claude Code and Codex.

### After phase 4 (Showcase)

Done ahead of the gate above ("the owner decides after phase 3"), during an unattended run told
to keep going until done, because making three demanding graphics is also the best test the loop
has had. The owner can still say phase 4 is not wanted as written.

Built: three graphics, each by a fresh agent session following `noacg docs skill` with CLI
0.13.0: a holding slate with a continuous canvas loop, a match-up card with CSS 3D depth, and a
quiz question with four Next steps and six operator buttons. Sources, `validate` output, frames,
the frame-rate probe and the findings are in `evidence/showcase/`.

Against AC-8:

- Each passes `validate` with 0 errors and 0 warnings.
- "A measured frame rate" could not come from `validate`, which reports none. It was measured
  with a probe written for this (`evidence/showcase/frame-rate.mjs`): all three hold the
  browser's pace on air, and each has a long frame in its first Take or its Reveal.
- `record` output is not there: `record` writes the library record a save would send, which
  adds nothing to `validate` here, and nothing was saved.
- The findings note lists every wall with its evidence. Three would have needed WebGL, all of
  them shading per pixel. Ten more are about the contract, the checks and the docs.
- The owner's verdict on how they look: open.

One product change came out of it: on the Tune tab a value under 0.1 (a grain of `0.035`, a
letter-spacing of `-0.02em`) now gets a slider of its own size, where it was offered one it
could not be moved on.

For AC-9: the showcase names a real gap, and a narrow one, so phase 5's design note was due.

### After phase 5 (Advanced tier design)

The note is `advanced-tier.md`, written in the same unattended run and reviewed by a session
that had not written it. The review kept the recommendation and found the first tier design
unsound in its safety net and its checks; the note now offers the tier as a sketch with its
open holes named, and says what the review found.

It recommends not building the tier now, and four smaller steps that stand without it: a
warning in place of "renders on every supported playout engine" for a graphic that asks for the
graphics card (`evidence/webgl-validate.md` is the receipt for today's answer), a frame-rate
measurement for every graphic, checks that can walk steps and state-bound buttons, and one
WebGL measurement on a real CasparCG.

AC-9 holds as written: the note answers each part and ends with a recommendation the owner can
accept or reject. Nothing in it is decided. None of the four steps is started.
