# What `noacg validate` measures

Every finding is `rule: message`. ERRORs block saving/exporting (the graphic would not play or
would not be editable); WARNINGs are measurements to read and judge. Resolve the cause, not the
message. Rules come from three instruments: the static gate (reads the code), the share-safety
screen (what the code DOES), and the live bench (runs the graphic in a real browser the way
playout will).

## The static gate (`validateTemplate`)

| rule | error/warn | what it checks | how authors resolve it |
|---|---|---|---|
| `files` | error (html/js), warn (css) | a pane is empty | write it |
| `runtime` | error | `play`, `stop`, `update` globals exist (or `spxRenderer.on(`) | define the four globals (contract §3) |
| `definition` | error | `window.SPXGCTemplateDefinition` parses out of the html | the `<script id="spx-template-definition">` with a valid object literal |
| `field-mapping` | warn | a DataField `fN` has no element `id="fN"` in the html | add the element (a hidden holder for input-only values) - the operator's value goes nowhere otherwise |
| `fields` | warn | the definition declares no DataFields | declare what the operator will change |
| `absolute-path` | error | a `/`-rooted `src`/`href`/`url()` | make it relative |
| `external-dependency` | error (in `noacg validate` and `save`) | an `http(s)://` or `//` reference | bundle it (fonts under `fonts/`, images under `images/`) |
| `missing-asset` | error (in `noacg validate` and `save`) | a relative `assets/…`/`lottie/…` reference the package does not carry. It does NOT check `images/`: a missing logo passes, so look for it in the frames. A missing font file is `font-not-in-package` | put the file in the package |
| `syntax` | error | `template.js` does not compile | fix the JS (and keep it ES5) |
| `step-target` | warn | a `stepGroups` selector matches nothing | the selector, or drop the step |
| `machine` | error | the NOACG_ANIM machine is off-shape, or machine data sits under an interpreter that predates it | take the machine from a type scaffold; never hand-edit the interpreter |
| `controls-missing-live` | warn | a declared live operation left unmet: an operator arrow with no `machine.controls` entry, or a `set`/`adjust` naming a field the graphic does not have. Never a field merely without a control | add the `controls` entry, or fix the field id (`references/contract.md` §5b) |
| `controls-name-teams` | warn | the buttons name the two teams in more than one way ("Goal A" beside "-1 Home"), or by the name typed now | one way in every label, the field that shows the team: `"Goal {f0\|A}"`, `"-1 {f0\|A}"` (`references/contract.md` §5e) |
| `controls-no-start` | warn | a button clears something with a time of its own (a penalty), and only typing starts it: the same number typed again starts nothing | a button that sends the field and starts the time on every press (`references/contract.md` §5e) |
| `list-order` | warn | a `data-order` rule that cannot be read: no JSON, a column its field's title does not name, or not on a list field. The operator gets no "Order by itself" | fix what the message names (`references/values.md` §1) |
| `anim-data` | warn | a `NOACG_ANIM` block exists but does not parse | regenerate from a scaffold, or let validate re-convert the authoring shape |
| `anim-data-target` | warn | a keyframe layer / reveal selector matches nothing | the selector matches an element of your markup (the spine's classes) |
| `anim-data-call` | warn | a step `calls` a function the JS does not define | define it in the runtime outside the markers, or remove the call |
| `anim-data-dynamic` | warn | a measured-motion builder is not defined | same |
| `svg` / `svg-binding` | error | inline SVG with `<script>`, `<foreignObject>`, `on*=`, network hrefs; an SVG-bound field lost its id | remove them; restore the id |
| `preview` | error | the preview threw a runtime error | read the message; it is the template's own exception |

## The share-safety screen (`templateBench`) - what the code DOES

| rule | what it refuses |
|---|---|
| `unsafe-js-network` | `fetch(`, `XMLHttpRequest`, `WebSocket(`, `EventSource(`, `sendBeacon(`, `import(`, `new Worker(`, `serviceWorker` |
| `unsafe-js-code` | `eval(`, `new Function(` |
| `unsafe-js-data` | `document.cookie`, `localStorage`, `sessionStorage`, `indexedDB` |
| `unsafe-js-frame` | reaching `parent` / `top` / `opener` |
| `too-large`, `too-many-assets`, `assets-too-large`, `asset-not-serializable` | >512 KB code, >24 assets, >12 MB of data URLs, a non-string asset |

A template that fails this screen is NOT benched (the bench executes it). A live graphic needs
none of these; data arrives through `update()`.

## The live bench (`benchTemplateRuntime`) - the graphic run the way playout runs it

| rule | error/warn | what it measures | how authors resolve it |
|---|---|---|---|
| `bench-editability` | error (warn on a hand-crafted region) | the studio editability contract: the `.<prefix>-box` spine, a readable `NOACG_ANIM` block, `:root` `--accent`/`--scale` | keep the spine + the `:root` variables; let validate convert your ANIMATION region |
| `bench-binding` | error | `update()` with a marker value reaches each field's element | `update` writes every `fN` into `id="fN"` (text -> textContent, img -> src) |
| `bench-preplay` | error | nothing is visible BEFORE `play()` (a keyed graphic shows nothing before its cue) | the root starts hidden (`opacity: 0` / `visibility: hidden`); `play()` reveals it |
| `bench-entrance` | error | the graphic is on air within 2 s of `play()` | the entrance reveals the root and finishes |
| `bench-overlap` | error (>=25% box overlap) / warn | two text elements collide in the settled state or under stress | give distinct information distinct space (flow/flex + gap, not colliding absolutes) |
| `bench-overflow` | error / warn | text clips at its panel, escapes the canvas, leaves the title-safe area; warn when a line's own mask cuts its end off | `width: fit-content` + a `max-width` cap so text wraps; stay inside the safe area |
| `bench-occluded` | warn | a text element is hidden under another box | stacking/order |
| `bench-unbacked-text` | warn | text sits on nothing (video) - a legibility risk | a plate, a shadow, or accept it deliberately |
| `bench-line-wrap` | warn (opt-in) | an identity line wrapped | shorten, or let it wrap on purpose |
| `bench-type-floor` | warn | a text FIELD renders below the category floor (20px at 1080p; 16px for a corner bug) | larger type |
| `legibility-*` | warn | the on-air design rules: size per role (supporting text under about 24px at 1080p, more strongly under 20px), contrast, protection over video (a panel, glass included, a scrim, a shadow or an outline), safe area | read each message; they are measured numbers |
| `bench-mark-unreadable` | warn | a brand mark with no plate of its own (bare ink: no tile, disc or shield behind it) does not read on the surface it sits on. A mark that brings its own plate is not judged | the mark's surface/ink, or the version of the mark on its own plate |
| `bench-field-unpainted` | warn | a declared text field reaches NO pixel in ANY of the machine's states | the field's element is visible where the operator expects the value to appear. A `hidden` field in a `noacg-data-source` holder is a REPORTED field and is exempt - it is read, never drawn. A field on the `.<prefix>-clock` element is driven with a time, which is what a match clock reads. A field also counts when typing into it alone changes what is drawn: a figure the graphic re-formats, the rows of a `Label | value` list, a cursor's colour, a QR code. A clock's start or end time in a `noacg-data-source` holder is read, never drawn, like its minutes; one the code never names is reported |
| `style-contract-unpainted` | warn | no rule paints with `--font-heading`, `--display-weight`, `--accent`, `--text-color`, `--text-dim` or `--panel-bg` | it plays, but a production can change only its place and size. Paint the type and colours it should be able to change with `var(--...)` |
| `font-not-in-package` | warn | text is painted with a named font family that has no `@font-face`, or whose `@font-face` names a file the package does not hold | the frames and the fit checks used a fallback font. `noacg fonts add "<family>" <dir>` for a Google font, or copy the file into `fonts/` and declare it under that exact name; then validate again |
| `bench-events-skipped` | warn | the bench pressed fewer than all of the machine's operator arrows (a ceiling of 24, or a from-state it could not enter) and names the ones it left | press them by hand before air, or give the graphic fewer arrows - a control surface an operator can read is smaller than that. A from-state it could not enter is a real defect: an arrow nobody can ever press |
| `bench-hidden` | error | the graphic is off air within 2 s of `stop()` | the exit hides the root and finishes |
| `bench-replay` | error | `play()` after `stop()` is on air again | entrances are `fromTo`, state resets |
| `bench-replay-state` | warn | a graphic with steps, after every step, Out and a second Take, shows every word and picture its first Take showed (crawls, rolls and loops aside) | Take puts back what a step's keyframes, hides and spans changed, not what a call or a dynamics builder changed: the first step undoes those (a call at time 0) |
| `controls-disagree` | warn | a button and a box that change the same text: the button is pressed before and after typing, and the graphic must then show what the boxes say. A `NOTE` says when a graphic was not checked whole. It sees text only, never a colour, a place or a picture, nor two buttons without a box, nor a box whose text comes only after a press or a step | the button changes the box's own value (`adjust` or `set` in `machine.controls`) and the graphic shows that value, never a count of its own; or keep one of the two |
| `bench-stress` | error / warn | the three layout checks again with the stress frame's own values (`shots/stress.png`): every text doubled (a line past 96 characters cut at a word), a field titled as a name or team (never a tag, code or role; in `Place 1: name` the word after the colon decides) at least a long real name (`Alexandra Konstantopoulos-Vandermeulen`, `Borussia Mönchengladbach`), every number one digit wider (at least three), every list at its longest option. Where a number that chooses what is shown (the next talk, a page) points past the end at that value, the text is judged again with every number at its sample; the frame itself still shows the empty end | make panels grow/wrap/shrink. What fails here is what that frame shows |
| `text-room` | warn | each of the first six text fields alone, at the step that shows it and at lengths climbing from 4 to 120 characters: where its text is first cut, leaves the screen or its panel, runs into other content, vanishes, or is set under the type floor or 55% of its drawn size, at a length an operator is likely to type | let the panel grow, let the line wrap, draw it larger, or say the limit in the field's title. The `Text:` lines report every field, warned or not, and say which were not measured |
| `bench-timeout` | error | the whole run exceeded its budget - usually a busy wait at load | event-driven setup only |
| `bench-runtime` | error | the document threw | the template's own exception |

## Readiness rows

`fields` · `lifecycle` · `layout` · `legibility` · `stress` · `editable` · `export` - each PASS /
WARN / FAIL / UNTESTED (untested = the bench did not run). All PASS/WARN = the graphic is
saveable and will play; a FAIL names the row to fix first.

## The frames (`--screenshots <dir>`)

`off.png`, `onair.png`, `stress.png`, then one frame per machine state the graphic's events reach
from the Take (`pp-b.png`, `result-final.png`, `timer-running.png`), each listed with the
`--event` presses that reproduce it. The rules above measure; these frames are for judging, so
open every one. Add `--background video` (or a colour, `checker`, or your own still) to judge
them on the ground they will air on: a transparent PNG shows on white in most viewers. For a
state at a later moment, `noacg screenshot <dir> --event <name>... --at <time> --out <png>`
(a clock 2 minutes on, a timer that ran out). A declared state the walk did not reach (it stops
at three presses) is named after the frames; reach it with `--event`.

The frames are one per STATE, so a button that moves no state (a goal that adds one, a reset) has
none: validate names those buttons. Press them, and every action the user asked for, in the order a
show would: `noacg screenshot <dir> --event goalA --event goalA --event final --screenshots <dir>`
starts from one Take and shoots after each press. `presses.jpg` has them side by side, and the text
says what each press moved. `REFUSED` is a press the machine has no arrow for where it stands:
a missing arrow or a press out of order. `looks the same as before once settled` is right for a
flash that plays and ends, and a fault for anything else. `NOT TESTED` and `Not asked for, so not
tested` name what you have not seen.

Over MCP the same frames come back as images: `{ "command": "validate", "path": "<dir>",
"screenshots": true, "background": "video" }`, and one state with `{ "command": "screenshot",
"path": "<dir>", "events": ["startTimer"], "at": "4s", "background": "video" }`. A frame on a
background is JPEG there (a transparent one stays PNG), and a validate answer carries at most six
state frames, naming the states it left out. `"screenshots": true` beside `"events"` is the frame
per press.
