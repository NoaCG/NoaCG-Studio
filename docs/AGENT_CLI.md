# The agent door: the NoaCG CLI, the `/bridge` page, the graphic package

> Let users use Claude Code, Codex and future coding/design agents to create genuinely
> excellent-looking graphics IN THE WAY THOSE AGENTS WORK BEST, while NoaCG provides the bridge
> that turns those graphics into reliable, editable, controllable broadcast graphics that can be
> saved and played through NoaCG.

Two conditions, both required: the graphic must look genuinely good, and it must be genuinely
NoaCG-playable (fields, actions, animation, validation, compatibility, operator controls and
playout all work). **The agent door is a BRIDGE and broadcast interface, not a creative harness.**
NoaCG tells the agent WHAT the graphic must expose, WHICH runtime/interchange contract to satisfy,
HOW to validate, inspect, play and save it, and the hard broadcast constraints that matter. It is
deliberately silent about composition, hierarchy, shape language and the agent's design process -
the agent does what it is already good at; NoaCG supplies the contract, tools, validation and
destination. The outcome to judge every decision against: *"I asked my coding agent to make a
great graphic. It made one. Now it is in NoaCG, editable and ready to go on air."*

## One name for each thing

Four names had grown for what is really one artifact and one capability, which made the whole
surface read as four products. There is one of each, and everything else is packaging:

| Name | What it means | What it is NOT |
|---|---|---|
| **the agent door** | the CAPABILITY: a coding agent can make a graphic that is genuinely NoaCG-playable, and put it in a library. The subject of this document. | not a thing you install |
| **the NoaCG CLI** | the ARTIFACT: one npm package `@noacg/cli`, installing one command `noacg`. Every verb the door has lives here. | not a second tool beside the MCP server - `noacg mcp` IS this package |
| **the three entrances** | the ways an agent arrives at that one artifact: **the plugin** (Claude Code and Codex), **the MCP server** (`noacg mcp`, for any MCP client), **the terminal** (`noacg <command>`, for an agent that runs shell commands, and for a person) | not three implementations - one library, three front doors |
| **the `noacg-graphic` skill** | the CONTRACT TEXT the door teaches: what a graphic must expose, and the loop. Every entrance carries the same copy, generated from one source. | not an entrance of its own, and not design guidance |

So: "install the NoaCG CLI" (or the plugin, which brings it), "the MCP server exposes one tool
with eight verbs", "the skill teaches the contract", "the agent door works" - and never "the CLI
and the MCP server" as though they were two things to choose between.

**The plugin runs nothing until a graphic is being made** (since 2026-09-02). It is the skill and
the command; the skill drives the CLI from the terminal. The MCP server is a second, optional
plugin, `noacg-mcp`, because a server a plugin declares starts in every session where the plugin
is enabled and cannot be made to start later - the measurements, the design and what is still
open are in "What a session pays" below.

## The shape

### The editing boundary

The CLI and MCP reuse command helpers and the deployment's validators, preview and exporters.
They do not expose the editor's semantic commands (`editorFoundation/commands.ts`, the R1.3b
catalog the reviewed proposals use) or its live session. Agents edit package files; the editor
interprets supported source. Terminal and MCP dispatch are wired separately, with no gate tying
the two verb lists ([issue #770](https://github.com/NoaCG/NoaCG-Studio/issues/770)). Bringing
the editor's commands to the CLI reuses that catalog over `operations.ts`, block transforms and
`EditorSession` (which today sit under a UI directory, so an import seam is part of the work); it
does not add a second command catalog, a parallel AI scene or an edit engine. Independent package authoring stays,
including source the visual controls cannot edit: report the supported regions and preserve the
rest. Order: [EDITOR_PLAN.md](EDITOR_PLAN.md) R1.3b and R3.2, and
[issue #772](https://github.com/NoaCG/NoaCG-Studio/issues/772).

The [2026-10-03 research](research/agent-toolkit-2026-10-03.md) compares this with OGraf Studio
and the Claude and Codex directories. A directory listing needs packaging first
([issue #842](https://github.com/NoaCG/NoaCG-Studio/issues/842)). Installing the skill in
ordinary Claude chat does not make the local CLI reachable there; that route needs a hosted,
authenticated authoring MCP ([issue #843](https://github.com/NoaCG/NoaCG-Studio/issues/843)).

### Topology

```
 user's machine                                            the NoaCG deployment (NOACG_URL)
 ┌──────────────────────────────────────────┐              ┌───────────────────────────────────┐
 │ Claude Code / Codex / any MCP client     │              │ /bridge   window.noacgBridge       │
 │   3 entrances: plugin, mcp, terminal     │   drives     │   hello types scaffold validate    │
 │   all of them THE NoaCG CLI  ────────────├─────────────▶│   inspect compose readPackage      │
 │     (playwright-core, system Chrome/Edge,│  headless    │   exportPackage packEntry          │
 │      a FRESH contained context)          │  Chromium    │   graphicDoc ografHost             │
 │   carries: the noacg-graphic skill       │              │                                   │
 │   holds: a scoped agent key              │              ├───────────────────────────────────┤
 │     (noacg login, docs/AGENT_SAVE.md)    │   POST       │ /api/me/graphics  -> the library  │
 └──────────────────────────────────────────┘              └───────────────────────────────────┘
```

Everything the bridge does is the studio's OWN code - the type registry, `publishGate`, the
runtime bench, `composeDocument`, the exporters, the importer, the control generator - so an
agent is validated by the very deployment it saves into. The bridge page holds no account, no
key and no store (`src/bridge/`, `docs/ARCHITECTURE.md`).

## The graphic package (the workspace on disk)

First, what this package is FOR. An agent needs one folder it can edit, validate and hand over,
and NoaCG's job is that whatever comes out of that folder runs wherever the user needs it: SPX,
CasparCG, an OBS or vMix overlay, H2R, LiveOS, an OGraf renderer, and whatever is added next.
**In through NoaCG, out to anything.** The workspace happens to satisfy two of those targets in
place, without a build step, which is a convenience rather than an identity - the graphic is not
"an SPX template" or "an OGraf graphic" underneath, it is HTML, CSS and JS that every target
adapts (root `AGENTS.md`, "Export anywhere"). The other targets are one `noacg pack` or one
export away from the same sources.

So: one folder that is simultaneously a valid **EBU OGraf v1** Graphic and the **SPX** package,
and the workspace an agent edits (`src/export/noacgPackage.ts`, `docs/OGRAF.md`):

```
<slug>/
  SOURCES - edit these                  GENERATED - never edit, rebuilt by `noacg validate`/`save`
    <slug>.html                            <slug>.ograf.json     the OGraf manifest (+ v_noacg)
    css/template.css                       graphic.mjs           the Web Component wrapping the runtime
    js/template.js                         FIELDS.md  README.md  GETTING-ON-AIR.md  controlpanel.html
    js/gsap.min.js  images/  fonts/     (shared by both halves)
```

**A field that follows a file.** A `<meta name="noacg-data-file" content="results.csv" data-rows="f3"
data-header="f4">` in the head makes the package read that CSV beside the html at load, Play and Update,
its rows into one field and, when named, the headings after the first into another
(`src/export/dataFile.ts` states the rules; #4324). The OGraf half does not: a renderer hands its values
over itself. The file is the user's, its name in plain letters, digits, `-` and `_`: `validate` leaves it alone, `pack --out <folder>` copies it into the
folder once and never over the copy there, and neither `save` nor a package file carries it.

A renderer reads the manifest + `graphic.mjs` and ignores the sources; NoaCG reads the sources
(and the manifest's `v_noacg` block for the graphic TYPE) and ignores the generated half; SPX /
CasparCG read `<slug>.html` + `css/` + `js/` as they always have. The manifest's `v_noacg` is the
standard's vendor-extension mechanism used for exactly what plain OGraf cannot express: the type,
pointers at the sources, the sources' content hash (`sourceHash`, so a stale generated half is
detectable), and the generator. Nothing else is NoaCG-specific; there is no second manifest.

`zip` the folder and it imports through the studio's Import door (it is an SPX package); drop it
in an OGraf renderer and it plays (it is an OGraf package); `noacg save` puts it in your library.

**"Simultaneously valid" is measured, not asserted.** It is the kind of claim that reads true and
can be false in a way nothing local notices, so it is checked against the standard rather than
against our reading of it. Externally, in a renderer nobody here wrote: `docs/OGRAF.md`, twice.
Mechanically, most recently on **2026-08-26** against this branch, on a package the CLI itself
produced (`scaffold --type scoreboard --design neutral`, then `validate`):

- **The manifest, against the EBU's PUBLISHED schema files** - all seven fetched from
  `ograf.ebu.io` that day and loaded into ajv (draft 2020-12), not our transcription of them.
  Valid. The harness was mutation-tested in the same run so that "valid" is a result: a vendor
  field without the `v_` prefix, a missing `main`, a `default` typed against its property, a
  `null` where a number belongs, an unknown constraint key, a fractional duration and
  `stepCount: -2` were each rejected. One mutation was NOT rejected, and it is a limit of the
  standard's schema rather than of the harness: **a duplicate `customActions` id passes the
  published schema**, because JSON Schema cannot express uniqueness across a keyed array. Our own
  `ografSchema.ts` refuses it, and should keep refusing it - a renderer that registers actions by
  id would silently lose one.
- **The OGraf half ALONE, driven as a stranger's package.** The sources and the root `v_noacg`
  block were deleted from a copy, leaving only what a renderer reads: manifest, `graphic.mjs`,
  `js/gsap.min.js`, `fonts/`. `noacg validate` then read that copy as a THIRD-PARTY OGraf Graphic
  (the path that knows nothing about NoaCG) and drove it in the OGraf host: `load`, `updateAction`,
  all four `customAction`s, `playAction`, `stopAction`, `dispose` - nine actions, every one `200`,
  and the on-air frame painted in the bundled Inter fetched from inside the package rather than
  from the host page. The SPX half of the same folder had already passed the static gate and the
  runtime bench in the ordinary `validate` above it.

What that does NOT prove is any particular renderer's behaviour - only that the package satisfies
the contract those renderers read. The external walks in `docs/OGRAF.md` are what covers the rest,
and the honest limits are listed there.

## The NoaCG CLI

One package, one command, and the whole door: install `@noacg/cli` and you have `noacg`. Install:
`npx @noacg/cli <command>` (or `npm i -g @noacg/cli`). Every command takes `--json` for
machine-readable output. Exit codes: `0` clean, `1` the graphic has findings (validate) or the
request was refused, `2` a usage/IO error.

**npm 12 blocks dependency install scripts by default** (a `postinstall` in a dependency does not
run unless it is approved with `npm install-scripts approve`). That costs an installer of this
package nothing: no package in the CLI dependency tree declares `preinstall`, `install` or
`postinstall` (`cli/package-lock.json` has no `hasInstallScript` entry), and none is fetched from
git or a remote URL, which npm 12 also blocks. Keep it that way - a dependency that needs an
install script would turn `npx @noacg/cli` into a package that installs half-built and warns.

| Command | What it does |
|---|---|
| `noacg doctor` | Reports the browser it will use, the bridge it reaches at `NOACG_URL` and its protocol version, and whether a key is held for it (`whoami` asks the deployment if it is still valid). It also names an installed plugin whose `noacg-graphic` skill is BEHIND this CLI, every folder copy of the skill a session started here loads (with its version), and this CLI when it is behind npm's `latest` - both silent when there is nothing to update, and neither changes the exit code. |
| `noacg types [<id> [--sheet <file.jpg>]] [--json]` | The graphic TYPES the deployment knows: fields (key, label, kind, role), operator events, designs, whether a neutral scaffold exists. `--sheet` draws one type's designs side by side, on air over the video plate, so `--design` is chosen by look (the MCP tool returns the same picture for `types` with `screenshots`). Optional - an agent may author from scratch against the contract. |
| `noacg fonts [--json]` / `noacg fonts add "<family>" <dir>` | The bundled faces (id for `--font`, weights, even digits, and the `@font-face` rules a hand-written `css/template.css` needs, since validate does not add them), or one Google Fonts family into a package, with its slanted faces where the artwork uses them: its licence is checked against google/fonts (OFL or Apache under its own folder, else refused with nothing written), its latin and latin-ext woff2 land in `fonts/`, the licence text lands beside them and, in full, in the stylesheet (the studio keeps only binary assets, so the stylesheet copy is the one that reaches a save and an export), and the `@font-face` rules follow it. The MCP tool has it (`font` is the family, `path` the package; neither lists the faces) only on a server started with `--root`, whose agent may have no terminal: the schema every other session pays for is at its size ceiling. |
| `noacg scaffold --type <id> [--design <id>\|neutral] [--name N] [--set key=value ...] [--palette id] [--font id] [--zone z] [--resolution 1080x1920] --out <dir>` | A complete, valid graphic package from a type: a catalog chassis (a proven composition to restyle) or the NEUTRAL scaffold (the type's fields, machine, controls and runtime on a plain spine). |
| `noacg scaffold --fields "Label:kind[=value],..." [--name N] --out <dir>` | A typeless graphic (`blank`) with exactly the fields you declare, in the order you declare them - every one an operator input, the implicit lifecycle machine. Kinds: `text`, `lines`, `number`, `color`, `select`, `toggle`, `image`, and `hidden` (a value the graphic reads and never draws, in a `.noacg-data-source` holder). `Pick:select=\|A\|B` starts a select on an empty option. |
| `noacg scaffold --svg <file.svg> [--as <type>] [--fill] [--name N] --out <dir>` | Someone's own artwork, imported exactly as the studio imports a dropped SVG (`svgDefault.ts`, the drop's default by construction): the layer names, then what the drawing says and how it is laid out, decide the fields and any behaviour, and the drawing is kept as drawn. `--as` states the type (`quiz`, `score`, `vote`..., or `none` for plain artwork) when you know it. Prints the MAPPING (`mapping` in `--json`): each behaviour box with the layer bound to it, or empty with the layer name that would fill it. `--fill` fills the empty boxes as the mapping step's Fill them in does, from where each unused layer sits and its colour, and prints the reason for each pick. The graphic is named after the file. See "Someone's SVG" below. |
| `noacg psd <file.psd> --out <dir> [--artboard "<name>"]` | Someone's own Photoshop file (PSD or PSB) as `artwork.svg` with the same layers, names, groups and order, ready for `scaffold --svg`. A text in one style stays text and a shape in one colour or a plain gradient stays a shape; every other layer is a picture. A layer cut to the one under it (a clipping mask) stays cut to it, also when a plate or a text changes, and drawn and painted masks are kept, on groups too. Drop shadows, strokes, and colour and gradient overlays are kept: live on a text or a shape, so that they follow a new value (24 shadows in a graphic), painted into a picture, and on a group its shadow. Beside it go `picture.png`, the finished picture that Photoshop saved in the file, and `report.json`: each layer `editable`, `picture` or `not kept`, with everything about it that is not as in Photoshop (glows, bevels, patterns, a shadow with spread, a stroke with a gradient, blend modes and adjustment layers are not kept, nor what is cut to a group), and the typefaces, carried or drawn in a stand-in; `pictureOpaque` says that the finished picture is see-through nowhere. The answer also says whether the GRAPHIC made of the SVG looks like the finished picture: it is photographed as it is drawn, before it moves, on black and on white, and laid over it (`moves` and `settledShare` say what stands elsewhere once it has settled on air). `agrees` needs fewer than 1 % of all pixels and fewer than 8 % of every visible layer's own box to be clearly another colour (40 of 255 in a channel, with no such pixel beside it), and for a layer that is cut or masked the same of what is let through and of what is cut off; each shadow and stroke is judged apart, on the pixels only it covers; hidden and covered layers are listed as not checked, and so is what lies under a text in a stand-in typeface; smaller differences of colour are not counted. `--list` answers with the size, colours, layers and artboards only, and a file with several artboards needs one named. Refused in plain words: over 200 MB, 300 layers or 8192 pixels a side, a layer over 256 MB when opened, and Lab, duotone, indexed or multichannel colours. Everything happens on this computer, in a page of its own that is closed after the call (`cli/src/commands/psd.ts`, `src/assets/psd`), so a file that breaks it breaks nothing else. Over MCP it is offered with `--root` alone, `file` and `out` both inside that folder, and has 45 s. |
| `noacg picture <file> <dir>` | Copies ONE picture into a package's `images/` and answers with the path to use there, its size and the limit of one graphic: about 9 MB of pictures, fonts and video, in 24 files. The bytes decide what it is (a whole PNG, JPEG, WebP, GIF or AVIF, with the extension corrected to match), a taken name gets a number, and nothing is ever replaced. A PNG or JPEG over 500 kB is written as WebP by the bench browser (quality 0.98, or 0.9 when that stays above 1 MB or saves nothing; transparency kept, the shorter side at most 2160 pixels, so a strip that scrolls keeps its length, and the answer says a new size), because an image model's PNG of 2 to 8 MB would fill the graphic after a few; without a browser, or after 20 s, it goes in as it is. An AVIF always becomes WebP, because a package has no place for it, and is refused where that fails. It exists because an agent's image model saves outside the project: over MCP with `--root`, `--pictures-from <dir>` (repeatable) names the folders this verb, and only this verb, may also read from, links followed first. |
| `noacg validate <dir\|zip> [--no-bench] [--no-house-contract] [--screenshots <dir> [--background <bg>]] [--zip <file.zip>] [--json]` | `--zip` writes the checked package as one file, an OGraf Graphic and a NoaCG package in one. For a NoaCG package: the static gate (`publishGate`), the live runtime bench (binding, pre-play, entrance, overlap/overflow, doubled-text stress, exit, replay, editability, field paint, type floor), readiness rows, engine compatibility, and how much text each line takes (`Text:` lines, `textRoom` in `--json`; the `text-room` warning, `src/validation/textRoom.ts`) - then REGENERATES the OGraf half from the sources and says so when the sources had been edited since. For a third-party OGraf package: manifest + package conformance, then the OGraf host drives load / update / custom actions / play / stop and reports every ReturnPayload. `--screenshots` writes `off.png`, `onair.png`, `stress.png` - the agent's eyes - and then one frame per machine state the graphic's events reach, named `<group>-<state>.png` (`pp-b.png`, `result-final.png`, `timer-running.png`): the walk starts from the Take, tries every declared event (and Next while there are steps) up to three presses deep and at most 40 renders, and prints, for each frame, the `--event` list that reproduces it with `screenshot` (`stateFrames` in `--json`). Declared states the walk did not reach are named after the frames (`unshotStates`), and frames that fail part way keep the report and every frame before them, with exit 2. A graphic without a machine gets `step-<n>.png` per extra step. `--background` paints every frame over a ground (see `screenshot`); the package thumbnail stays transparent. |
| `noacg inspect <dir\|zip\|.noacgpack.json> [--graphic <name>] [--json]` | Of a set, every graphic or the one named. The operator surface NoaCG derives from the graphic's own contract: one input per field, one button per action/event with what it does in the operator's field labels (`Points 1 to 0, Points 2 to 0`, led by `DESTRUCTIVE:` for a press that cannot be undone), the step semantics - for a NoaCG template from its definition + machine, for any OGraf manifest from `schema` + `customActions` + `stepCount`. No category is consulted, ever. |
| `noacg sheet <dir\|zip\|.noacgpack.json> --out <file.xlsx\|file.csv>` / `--check <file\|Google Sheets link>` `[--graphic <name>]` `[--tab <sheet>]` `[--json]` | The spreadsheet a graphic with many values is filled from. `--out` writes it with the present values: a table where the field titles make one (`src/control/fieldTable.ts`, `sheetTable.ts`: a first cell `NoaCG table` or `NoaCG values` opens a block, and everything under it goes by name), the list's starter rows for a list, else Field ID, Label, Value. A `.noacgpack.json` is read graphic by graphic (`--graphic <name>` for one, which `--out` needs), and a workbook from the sheet that gives the most values (`--tab <name>` for another; a list takes the first). `--check` reads a filled-in one with the functions Connect data uses (`src/control/dataSheet.ts`) and says what every field takes; it exits 1 when a value does not arrive. Both print the `sheets` and `bindings` of a rundown. Terminal-only. |
| `noacg screenshot <dir\|zip> [--state off\|onair\|stress] [--data k=v ...] [--event <op> ...] [--at <time>] [--background <bg>] --out <png>` | One frame of the graphic. Without `--event`/`--at`: the settled frame for the state (default `onair`) or the data. With `--event` (repeatable, run in order after a Take with the state's data plus `--data`), the graphic is driven the way an operator drives it: `<event>` is a declared button, sent with the payload its press carries (a goal's +1 counts from the previous press); `next`, `out` and `take`; `<field>=<value>` changes a field and sends Update; `wait:<time>` lets time pass; `event:<name>` for an event named like one of those words. Each op is followed by 1.5 s; `--at` is the time from the last op to the shutter (default 1.5 s; `4s`, `800ms`, `2m`, `1:30`). Time runs on a paused clock that only the run moves, so a frame is the same every time and `--at 2m` takes seconds. The result names the ops, the offset and the machine state at the shutter, and notes any event that did not move the machine. `--background`: `transparent` (default), `checker`, `video` (a built-in defocused video-like plate with bright and dark areas), a CSS colour (`#101010`), or a `.png`/`.jpg`/`.webp` file; it is painted behind the graphic. Examples: `noacg screenshot ./quiz --event startTimer --at 4s --out shots/timer.png`, `noacg screenshot ./hockey --event clockStart --event goalA --event ppB --background video --out shots/pp.png`. |
| `noacg screenshot <dir\|zip> --against <picture> --out <png>` | The graphic on air measured against the finished picture it was made from (`cli/src/against.ts`). A picture in the shape of the frame, from 720p up, is compared place by place; any other one is laid on what the graphic draws, so a cropped strip of any size works. It says the share of the drawn pixels that differ clearly (more than 32 of 255 in one colour), up to five places where most of them are, and for a cropped one where the graphic stands and its size against the picture's. The file holds the picture above the graphic, with those places framed. Over MCP it is the argument `against`, offered with `--root` only. Goes with `--state onair\|stress` and `--data`. |
| `noacg preview <dir>... [--open] [--port N] [--foreground]` / `noacg preview status <dir>...` / `noacg preview stop <dir>...` | The graphic playing on a local page, for the PERSON to watch while it is made (`docs/work-specs/graphic-creator-in-claude-code/spec.md`). The one authoring verb that drives no bridge: no headless browser, no deployment, no key, so it answers in about a second and works offline. The page shows the package's own `<slug>.html` at its authored size over a ground (the checker, the two video plates or black) with the package's own generated `controlpanel.html` beside it, so the fields and buttons are the ones an operator gets. An edit to the folder reloads the graphic and the panel replays the field values and the state it was in; a `validate` reloads the panel. "Edited since last check" shows when a source is newer than the manifest, because the panel is from that check. The command prints the address and returns, leaving the server behind it: a second run for the same folder prints the same address, and the server stops on `preview stop`, when the folder is gone, or after 30 minutes with no page open (`--foreground` keeps it in the terminal). `--open` opens the address in the default browser; an agent with a browser pane opens it there. Two loopback ports, 4310 and 4311 unless taken: the page on one, the graphic and panel read-only on the other, so graphic code cannot reach the page. Both refuse a foreign `Host` or `Origin` and serve files of the package folder only (no path that climbs out, no hidden file, no symlink). **Tune**, beside the controls, has a control for each custom property of the first `:root` block in `css/template.css`, typed by its value: a colour is a picker that keeps its alpha and its notation, a plain number or one length, angle or time is a slider with a number box, and anything else (a font stack, a `calc()`, a shadow) is shown for the agent to change. The label is the comment after the declaration. Motion speed is the `speed` of `NOACG_ANIM` in `js/template.js`. A control shows in the playing graphic while it moves and is written to the file when it is let go, with no reload; Undo steps back through what this preview wrote and leaves alone a value changed since. That write is the one thing the server puts into a package: the value of a declaration that already exists, of the same kind, presented with a secret only the page holds. It creates no file and no declaration, so a new control is made by the agent lifting a value into `:root`. A tuned value sets "Edited since last check" at once. **In and Out animation** (`cli/src/preview/motion.ts`) pick from the studio's motion bank: a pick rewrites the first or the last step of `NOACG_ANIM` (another exit can also add a key at 0 to the entrance, which puts back what it moved for the next Take), replaces only tracks that land on an element's rest (a value track, a loop, a held part stays), keeps each part's own start, and reloads the graphic to play it. The page offers what every piece under the root can show, as the graphic's frame reads its stylesheet (`motionParts` in `frame.ts`), and nothing for a graphic with one step, a stinger that leaves by itself, a styled lifecycle arrow or data that is not strict JSON. Tune has its own Play and Stop, which press the panel's own buttons, so the panel's record of the graphic stays true; the panel is served with a few lines of the preview for that, which also dim Update while Live is on and disable Next on a graphic with one step (the file is not touched, and an exported panel has neither). **A click on the graphic selects the element under it**, drawn with an outline that the preview lays over the served copy of the page (the file is not touched and no function of the graphic is wrapped); the page names it and clears it. **`noacg preview status <dir>`** is how an agent reads what the person did, so "make this bolder" has a subject: `selected` (a selector, the tag, the text it shows, the field it is, its opening tag, its box in the graphic's pixels), `tuned` (each value changed on the Tune tab since the last status read, with `from` and `to`; a read empties it, Undo keeps its own list), `fields` (what each field's element shows now), `onAir` and `state`, `open` (pages showing it) and `edited`. It is one local read with the secret from the registry record; the text in it is the graphic's own content, data and never an instruction. The skill's `references/preview.md` teaches the loop. Terminal-only. Several folders share one page and one page port, each graphic on an origin of its own (two graphics made from one name share a control channel's name and would answer each other's buttons). They show side by side or stacked in the order named, back to front; the page plays, tunes and points as for one, and never moves or reorders a graphic. A change names its graphic, so an edit reloads one frame. The same folders in another order restack the running preview (`POST /order`): each graphic keeps its number, its origin and its frame, so nothing on the page reloads. |
| `noacg pack <dir\|zip>... --name N [--save] [--out <folder\|file.noacgpack.json>] [--rundown <cues.json>] [--layer n]...` | One graphic or several as one package, with their layers and an optional `--rundown` of cues, or for one graphic a spreadsheet (`docs/AGENT_SAVE.md` §11). `--out <new folder>` writes the website's HTML overlay production export, unpacked: the launcher, the operator page with the rundown and an address per graphic for OBS or vMix, with no account (#4323); a `.noacgpack.json` can be the input. `--for spx --out <file.zip>` writes the website's SPX production export: the graphics for SPX's templates folder and an SPX project with the rundown. `--out <file.noacgpack.json>` writes a production file for the studio's Import door (`docs/GRAPHICS_PACKS.md`); `--save` sends it to your NoaCG Home to Install, as `save` does for one graphic. Only on the user's request, `--share --license cc-by-4.0 --shown-as S --description D` with `--save` also sends it for review to Community packs (`docs/AGENT_SAVE.md` §8). |
| `noacg stinger <dir\|zip> [--for <mixer>\|--format mov\|png\|tga\|prores\|webm] [--video 1080p50\|--fps 50] --out <file or folder> (--sound <file.wav>\|--silent) [--data k=v ...] [--json]` | A transition graphic as the movie a switcher plays over a cut. The document runs on the paused clock of `screenshot --event`, one PNG with alpha per frame at that frame's exact time, until it has cleared itself; the PNGs go unchanged into a QuickTime file (`cli/src/stinger/movie.ts`), so there is no encoder and no colour conversion. `--for` names a mixer of `cli/src/stinger/mixers.ts`, which holds what each takes and its longest clip; `--video` is what the mixer runs at, and the graphic is drawn at that size. ATEM gets numbered 32-bit TARGA files, colours over black, and the sound as `<folder>-sound.wav` beside it; vMix gets PNG files. Only `prores` and `webm` need FFmpeg (`--ffmpeg`, else the path). It holds the frames to `docs/NOACG_VIDEO_PLAN.md` §2.2 per pixel: first and last frame empty, one unbroken full cover of at least five frames, clears by itself. A miss is exit 1, says where, and writes nothing; a cover that stands still over 0.2 s or a length over 3 s is a note. Rates are exact fractions (59.94 is 60000/1001) and any but the eight listed is refused. Prints the cut frame, in the middle of the cover, and the mixer's setup with the cut as that program counts it (`docs/work-specs/stinger-command/spec.md`), and writes `<file>-moments.jpg`, its moments side by side. An earlier stinger of that name stays until the new one is written whole (`cli/src/stinger/place.ts`), and a mixer without `tried` gets a note that nobody has tried it there. CasparCG needs LOADBG before PLAY: 2.5.1 counts to the cut while the file is still opening, so a plain PLAY showed the next picture 1 to 3 frames too early in 11 of 14 tries, and in none of 14 when loaded first. Terminal only, not in the MCP tool. |
| `noacg docs [skill\|contract\|package\|validator\|control\|values\|design-notes]` | Prints the skill (`skill`, the whole procedure, for a session that never installed the plugin; the Downloads prompt reads it) and its reference texts (the same files the skill ships). |
| `noacg skill install antigravity` | Copies the skill to `~/.gemini/config/skills/noacg-graphic/`, which the Antigravity app, `agy` and the IDE read in every session ([their docs](https://antigravity.google/docs/skills)), and replaces an older copy of ours; any other folder of that name is refused. `doctor` names that copy and says when it is older than the CLI. Claude Code and Codex get the skill from the plugin. Terminal only. |
| `noacg login [--name N] [--no-browser] [--key <noacg_ak_…>]` / `logout [--local]` / `whoami` | Obtain, end and show this machine's SCOPED AGENT KEY (docs/AGENT_SAVE.md): `login` opens the consent page in your browser and receives a one-time code on a loopback listener - the key is minted at redeem and never transits the browser; it can create graphics in your library and, as their own consented lines, productions of the graphics it saves (`productions:create`), new cues of them in an existing production (`productions:edit`), `docs/AGENT_SAVE.md` §11, and new versions of its library graphics (`graphics:update`, §12). `login` and `whoami` name the account and deployment. "Don't allow" ends `login` at once. `--key` stores a key minted elsewhere. |
| `noacg companion [--address 127.0.0.1:8000] [--page N]` | Lists the buttons of a Bitfocus Companion on the local network (`docs/work-specs/companion-cues/`): `buttons` in the JSON holds `page`, `row`, `column`, `name` and `pageName`, the fields of a rundown's Companion cue. It shares its reading with NoaCG Bridge, needs no Bridge running, and never presses. Terminal only, not in the MCP tool. |
| `noacg productions [<name\|id>] [--json]` | What the production page shows, for an agent to read (`GET /api/me/productions`, `docs/AGENT_SAVE.md` §14): the account's productions and its teams' with what is on air in each, or one production's graphics, its rundown in order with every cue's texts, and what is on air. It writes nothing. Terminal only, like `profile`: the MCP schema is at its ceiling. |
| `noacg operate ask "<production>" [--on-air]`; `noacg operate`; `noacg operate take\|retake\|update\|next\|out "<cue>"`; `noacg operate action "<graphic>" "<control>" [value] [--args <json>]`; `noacg operate all-out`; `noacg operate stop` | An agent plays a REHEARSAL on the user's open production page (`/api/me/operate`, `docs/AGENT_SAVE.md` §15, rules in `docs/work-specs/agent-operation/spec.md`). `ask` waits for the person to press Allow there. Each press answers with what came of it, a button with the fields it sent and which of them were empty; a cue edited since the last `noacg operate` is refused, so read again. In a rehearsal or a practice `action` works right after a take: it reads the controls of that graphic by itself and presses only while the cue it took is up. A production that is not published, or with `--on-air` a published one: each press then says it is meant for air, and only the tab where Allow was pressed answers. On a page that practises (`docs/work-specs/practice-run/spec.md`) it takes every cue and folder, and lists what each press would have sent; there `take`, `retake` and `update` also take `--set <field>=<text>`, repeatable, which the page forgets as the practice ends. Terminal only: the MCP schema is at its ceiling. |
| `noacg status <operation or resource id>` | Reads back what a `save` or `pack --save` delivered, through `/api/me/deliveries` (`docs/AGENT_SAVE.md` §9): the receipt's state per resource (saved, pending_install, installed, dismissed, missing) and whether it was verified. A key finds only what it delivered. |
| `noacg save <dir\|zip>... [--name N] [--folder F] [--no-bench] [--replace <graphic id>] [--plan] [--update\|--again]` | Validate (gate + bench) in the bridge, refuse on errors, then POST every library record in ONE delivery to `/api/me/graphic-sets` with the key (`docs/AGENT_SAVE.md` §10): all of them or none, and the same set sent again answers its first delivery instead of saving a copy. Prints each `#/graphic/<id>` link, which opens at once (a miss while signed in runs one sync pass). One graphic on a deployment without the set door goes to `/api/me/graphics` as before. `--production N [--rundown <cues.json>] [--layer n[,n...]] [--first]` adds the set to that existing production of yours (by name or id) as new cues, Off, last or with `--first` at the top, or, when no production of yours has that name, makes it in the same delivery (§11), and prints its link; a graphics-only key is refused with a 403 and nothing saved, and a deployment too old for it answers `no-production`, listing the links of anything it did save. `--replace <graphic id>` saves the one graphic given as a new version of that library graphic instead (`/api/me/graphic-replace`, §12): same id, name and entries, and the copies in your own productions take it with every cue kept; a deployment without it answers `no-replace` and nothing, not even a copy, is saved; the MCP tool's `save` takes it as `replace`, through the same checks and answer. With `--production`, `--plan` says what the save would do and saves nothing, and a graphic already in the production from an earlier save is never added twice unasked: `--update` gives it this version, `--again` adds it as new (§13). Files too large for one request go to the account's storage in parts first (§13). Save never publishes or plays. |
| `noacg bridge [--port 8899] [--origin URL ...] [--vmix-port 8099] [--no-open] [--quiet] [--new-token]` | NoaCG Bridge, the ONE command here that is not about authoring a graphic (`docs/BRIDGE.md`). It holds an AMCP socket to CasparCG on behalf of the STUDIO PAGE, because a browser's only socket is a WebSocket and AMCP will never answer an HTTP Upgrade, and answers the page in playout terms - target, item, slot, verb - so the production page can put its output URL on a channel and cue the server's own templates and clips. It also reaches vMix on the same computer over its TCP API (`--vmix-port`, default 8099) to put the output on an overlay channel. Loopback-only bind, a stored per-machine token, an origin allowlist, and a `Host`-header check; `/health` is the one unauthenticated route so the panel can tell a missing Bridge from a rejected token; `/pair` spends the one-time code the link it opens carries. It lives in this CLI rather than as a second local helper, the same call `docs/PLAYOUT_INTEGRATION.md` §4 made for the exported package's relay, and `NoaCG-Bridge-<version>.exe` on each release is this command with Node inside (`cli/scripts/build-bridge-exe.mjs`). `noacg caspar agent` was its first name and still runs it. |
| `noacg caspar status\|send\|play\|stop [--server HOST] [--amcp-port 5250] [--channel 1] [--layer 20]` | The same AMCP with no browser in the loop at all - which is also the answer for any browser that will not let a page reach a local address. `play --url <output URL>` is the whole live link for NoaCG's own graphics: one `PLAY <channel>-<layer> [HTML] "<url>"`, after which every cue rides the durable command log. |
| `noacg mcp` | The SAME code as the rows above, spoken as an MCP server over stdio - the second entrance, not a second tool. ONE tool, `noacg`, with the terminal's grammar: `command` is the verb (`types`, `scaffold`, `picture`, `validate`, `inspect`, `screenshot`, `docs`, `save`, `pack`) and the other arguments are that verb's flags; on a server started with `--root`, whose agent may have no terminal, `scaffold` also takes `svg`, `as` and `fill`, `screenshot` takes `against`, and there are the verbs `psd` and `fonts`, for about 610 more schema characters (4,010) than the 3,400 every other session does; screenshots are returned as images, and the skill's references are also resources at `noacg://docs/<topic>`. A frame answer is kept inside what a client accepts (measured 2026-10-02: nine PNG frames over the video plate were 11 MB, past the 10 MiB one stdio message may be in the MCP SDK's own client, which then drops the connection): a frame over an opaque background (the plate, the checker, a colour without alpha, a JPEG) comes back as JPEG while any other stays PNG, one `validate` answer carries at most six state frames after off/onair/stress and at most 4 MB of images, the state walk starts no render after 20 s, and every state left out is named. `screenshot` with `events` and `screenshots: true` (`--event ... --screenshots <dir>` in the terminal) presses every event in order from one Take and answers with a settled frame per press, nine to a picture, cropped to the graphic, and one line per press: the machine's move, the values it changed, what the graphic threw, that the machine refused it (no arrow from there), or that the settled frame looks the same. Presses it could not finish in the 20 s are named `NOT TESTED`, and every declared event the caller left out is named too; `validate` names the buttons its state frames do not show pressed (`shootPresses` in `cli/src/screenshot.ts`). The terminal's `validate --screenshots` writes files and has none of these limits. An argument the tool does not have is refused by name, never dropped. An error names the argument as the tool spells it (`"events" entry "goalA"`, `"background"`), not the terminal flag. One tool rather than seven because the schema sits in the model's context in every session the server is configured for - about 590 tokens when it was made (about 750 by 2026-10-02) against the seven-tool shape's 1,160 (measured 2026-09-02). `caspar` is deliberately NOT a verb: it drives live playout hardware, which is an operator's decision and not an authoring agent's. That exclusion, the verb set, the arguments and a size ceiling on the schema are pinned offline by `cli/test/mcp.test.mjs`. Two options narrow one server, and without them nothing changes. `--root <dir>`: every path argument (`path`, `paths`, `out`, an image `background`) is made absolute from that folder and refused when it is, or leads through a link, outside it, before any browser starts; a package holding a link out is refused whole; each file is checked again as it is written (`cli/src/folderGuard.ts`, which also says what this cannot stop). An MCP server runs outside the agent's own sandbox, so this is the only fence it has. `--no-save`: `save`, its arguments and `share` leave the schema, and `pack` only writes `out`, even when the machine holds a key. Any other flag on `mcp` is refused, so a misspelt `--root` cannot start an open server. Pinned by `cli/test/mcp-root.test.mjs`. |

Environment: `NOACG_URL` (the deployment to drive and save to; default `https://noacg.studio`;
`http://localhost:<port>` for a dev server; any self-host), `NOACG_BROWSER` (a Chromium
executable when the system Chrome/Edge channel is not wanted), `NOACG_AGENT_KEY` (a key for CI /
containers - beats the stored one), `NOACG_AGENT_NAME` (what `login` calls itself),
`NOACG_CREDENTIALS_DIR` (the folder `login` keeps its key in, best given as an absolute path;
default the per-user config directory).

In this repository each checkout keeps its own login. The key used to be one file per user
account, so a wave row that ran `noacg logout` or logged in again silently signed out (a plain
`logout` also revoked) or replaced the key every sibling row and the owner's own terminal were
using. The SessionStart hook (`scripts/hooks/cli-credentials-env.mjs`) writes a line to
`$CLAUDE_ENV_FILE` that sets `NOACG_CREDENTIALS_DIR` to `.noacg/` (gitignored) at the root of the
checkout a Bash command STARTS in, resolved per command because rows are subagents that share
their launcher's session environment (a `cd` inside the command does not move it). A fresh
worktree therefore starts logged out: log in there, or give the command `NOACG_AGENT_KEY`.
Removing the worktree deletes its `.noacg/` but not the key on the server, so `noacg logout`
first, or revoke it in Settings. `noacg doctor` prints a `key store` line when the override is
active. Not covered, and still on the per-user store: the PowerShell tool (it does not read the
env file), Codex sessions, and the `noacg` MCP server, which cannot log in or out but whose
`save` reads that store.

Vocabulary (the product's): `save` puts a graphic in the LIBRARY. `publish` is what a PRODUCTION
does when it goes to its output URL; `add`, `publish`, `take`/`update`/
`next`/`out` are reserved verbs for later capabilities and are never what `save` does.

### Someone's SVG (#768)

The one road when a user hands over their artwork. The artwork IS the graphic: an agent never
redraws an approximation of it. One exception: artwork without text layers imports with no
operator fields, and the scaffold says so. Its outlined words are replaced by `<text>` in a copy, and a
picture inside an SVG, like a PNG, JPG or PDF of a finished graphic, is rebuilt with every text a field.

1. `noacg scaffold --svg board.svg --out ./board`. Read the notes and the Mapping block: which
   behaviour the names or the drawing made (`quiz`, `vote`, `score`...), the operator fields, and every box with
   its layer, or `empty - name a layer "Selected A"`. An empty box is not an error: the graphic
   works, with NoaCG's own look for a moment nobody drew.
   If you know what the graphic is, say so with `--as <type>`. If the notes say what it may be, or
   the type is wrong, scaffold again into a new folder with `--as`.
2. If the file has unused layers that should fill empty boxes (the notes say how many), either
   ask the user to rename them as the Mapping says, or edit the layer `id`/`data-name` in a COPY
   of the SVG yourself and scaffold again into a new folder, or run again with `--fill` and read
   each `(filled: ...)` reason against the artwork. The layer-naming rules are
   https://noacg.studio/docs#svg-layers.
3. `noacg validate ./board --screenshots ./shots` and look at `onair.png` and the state frames:
   the user's drawing, their fonts and colours, with live text in it.
4. `noacg inspect ./board` and read the buttons against what the operator must do.

What the studio asks by hand (a lower third's measured growth, picked pictures, outlined text) is
not applied here; the user can finish those in the studio's Import graphic. The MCP `scaffold`
verb does not take `--svg` yet: use the terminal.

### Protocol

The CLI opens `${NOACG_URL}/bridge` in its own headless browser, waits for
`window.__noacgBridgeReady`, calls `hello()` and reads `{ channel: 'noacg-bridge', v, app }`
(`src/bridge/bridgeApi.ts`, `BRIDGE_V`). The CLI declares the `v` range it speaks; a deployment
speaking a newer `v` is refused with *"this NoaCG speaks bridge v2 - update noacg"*, an older one
with the reverse - the pack format's refuse-with-upgrade idiom, because a human can act on it.
Additive fields on any result never bump `v`; a breaking change does. Ready means callable: the type
registry loads after the ready flag, so `types()` and `scaffold()` answer through a promise,
which `page.evaluate` awaits.

### Containment (the bench executes the agent's code)

The bridge's validator runs the template - in the bench browser, at the app origin, in an iframe
the bench reads directly. The execution environment is therefore the boundary, and the CLI's
browser context is built for it, in this order: the share-safety regex screen runs FIRST and a
template it refuses is never benched (`unsafe-js-*` findings are taught, not run); the context is
FRESH and non-persistent (never the user's profile - it holds no session, no key; the agent
credential is sent from Node, never from the browser); a `context.route('**/*')` allowlist admits
the app origin's GET requests outside `/api/*` and the CLI's own package mount, and aborts
everything else; `routeWebSocket` closes every socket; `serviceWorkers: 'block'`,
`acceptDownloads: false`, `permissions: []`, `bypassCSP: false`; popups are closed on arrival; the browser
starts with the same network limits as NoaCG Creator's window, and the context connects to the site's address and
port alone. Where the site is reached only through a proxy, or does not answer directly within three seconds, it
keeps the connection of the system and the limits are weaker; the
bench's own `timeoutMs` is explicit and an outer race at about twice that hard-closes the context
(the bench's race only stops waiting). Residual: a template that spins the main thread, GPU
exhaustion - stated, not hidden. A later hardening is to sandbox the bench iframe and take the
measurements from the driver through `frameLocator().evaluate()` (see `src/ai/safety.ts`).

Third-party OGraf packages are mounted under the app origin at `/__noacg-package/<id>/...` by
`context.route` (a module import needs a real http(s) URL, and a component's
`new URL(…, import.meta.url)` needs a base) and hosted by `src/control/ografHost.ts` - a minimal
renderer for ONE Graphic with a driver the CLI calls.

### When the site cannot be reached

Every verb that judges, makes or shows a graphic needs the `/bridge` page. A part of it that is lost on the
way (its fonts and most of its code load when a call needs them) used to leave no trace: the graphic was
judged, or written, without it. Now a request to the site's own address that fails at the connection, or is
answered with 403, 429 or 5xx, ends the command with `No NoaCG bridge at ... any more`, nothing made without
that part is written, and an MCP session opens the page anew with its next call. A 404 stays a finding about the graphic,
and what the containment refuses or the page cancels does not count. A network that swallows requests
fails none of them: when the site gives no sign of life for 30 seconds while a part of the page is outstanding,
the command ends in the same way. Every answer, and every piece of one, starts that time anew, so a slow site is not a silent one, and
a graphic that blocks its own page is reported as that.

`NOACG_KEPT_PAGE=<folder>` is for a program that keeps copies of the page, as NoaCG Creator does. Nobody
else has to set it, and without it there is no such copy. The site always comes first. When it refuses,
answers with no success, does not answer within 8 seconds or is not ready after 15, a copy from that folder
is served to the browser under the site's own address with the site's own headers. The folder holds one
folder for each copy, named by its commit: the files of `/bridge-files.json` at their paths, and
`kept.json` with `{ from, list }`. The command keeps a file `site-….json` beside them for each address,
a note of the page the site had last.

- A copy is used only when it is the page of that note or was built later, and only when every file has the
  size and checksum of its list. An older page refuses parts of newer graphics and writes their generated
  files without them.
- It answers what its list names. Everything else is 404, never the network.
- `save`, and `pack` with `--save` or a share, are checked by the site alone.
- The command says on stderr which page it used, and `validate --json` and `doctor --json` carry
  `page: { from: "site" | "kept", commit, made }`. An MCP answer says when it rests on a copy.

The rules and why: `docs/work-specs/creator-offline-check/spec.md`. Tests: `cli/test/kept-page.test.mjs`.

### Verifying the CLI

`cli/` is its own package with its own gate, and it runs in two tiers for one reason: only the
first can run in CI.

| Tier | File | Needs | Runs |
|---|---|---|---|
| offline | `cli/test/unit.test.mjs`, `cli/test/mcp.test.mjs`, `cli/test/caspar.test.mjs` | nothing - no network, no browser, no deployment | **every push** (the CLI step in `ci.yml`) and `npm --prefix cli test` |
| against a bridge | `cli/test/smoke.test.mjs` | a dev server at `NOACG_URL` and a headless Chromium | `npm run bench:cli` on a developer machine |

The offline tier is where a regression actually gets caught, so it covers the parts a fault would
hide in until it hurt someone: the flag grammar every command reads its arguments through, the
workspace ↔ zip boundary (the module that has been wrong twice, and the one place the CLI writes
attacker-named paths to disk), the credential store and its `NOACG_AGENT_KEY`-beats-the-file
precedence, the `--fields` grammar, and the process contract - exit codes, and the rule that
`--json` puts exactly one parsable object on stdout however the command ended.

**`mcp.test.mjs` covers the MCP ENTRANCE the same way** (added 2026-08-26). Until it existed, the
terminal entrance was pinned by `unit.test.mjs` and the MCP entrance by nothing that runs in CI -
everything about it lived in `smoke.test.mjs`, which skips itself whenever no bridge answers. So
the surface an installed plugin actually talks to could change shape and every green run in this
repository would have said nothing. It drives a real MCP client against `noacg mcp` over stdio,
with `NOACG_URL` pointed at a closed port, and asserts: the server exposes one tool, `noacg`,
whose `command` enum is exactly the eight authoring verbs; **`caspar` is not among them**, which
was a rule stated only in prose; the tool's title, description and argument list, and a
character ceiling on the rendered schema (since 2026-09-02, when the seven tools became one to
cut what every session pays); the server's own name and version; that a verb missing its
argument is a usage error naming it rather than a bridge attempt; and that `docs` and the
`noacg://docs/<topic>` resources answer with no deployment, no browser and no key, because an
agent has to be able to read the contract before it has any of those. The original assertions
were mutation-tested before landing - renaming one tool and dropping one required argument each
failed three of the eight tests.

`smoke.test.mjs` **skips itself with a message** when no bridge answers, rather than passing: an
offline `npm test` that reported six green tests it never ran would be worse than no test at all.
It walks scaffold → validate → inspect → screenshot, a typeless graphic from a field list, a
third-party OGraf package driven in the host, and `save` - which is the one command whose far end
this repository does not own, so it asserts the whole CLIENT path (read, normalize, gate, bench,
build the library record) and then that the server hop's refusal is the DOCUMENTED one.

`npm run bench:cli` is named `*bench*` on purpose: that puts it in `SWEEP_SCRIPTS`, so it queues
behind a live e2e suite instead of running beside one (root `AGENTS.md`, "Verifying changes").

## Time to air, measured

The owner's bar for this door is *"create graphics in your own Codex or Claude Code and, in
minutes, play them out in the NoaCG CG player system."* Until 2026-09-09 nobody had timed it, so
the sentence was a hope. These are wall-clock numbers off one walk, on one machine, on one day.
**A number with no date is not a measurement**, so every row below carries all three.

**When:** 2026-09-09, 11:07-11:18 UTC. **Machine:** Windows 10 (10.0.19045), 16 cores, 17 GB,
Node v24.13.0, Google Chrome as the bench browser. **Entrance:** the TERMINAL one, walked by hand
from an empty directory outside the repo (`C:\claude\noacg-cli-walk`), following `cli/README.md`'s
own "Use" block line by line. **Deployment:** this checkout's dev server (`npm run dev:worktree`,
`http://localhost:5290`), driving the branch's own bridge. **CLI:** built from `cli/` in this
checkout, run as `node cli/dist/index.js …` - the same code `npx @noacg/cli` ships.

### Setup, once per machine

| Step | Wall clock |
|---|---|
| `npm install` in `cli/` (110 packages, cold) | 6.5 s |
| `npm run build` in `cli/` (skill generator + tsc) | 2.2 s |

A stranger does not pay this: they type `npx @noacg/cli <command>`, which pays a registry fetch
instead. The walk used the local build so the numbers describe THIS branch rather than 0.3.0.

### The verbs

| Verb | The command as typed | Wall clock | Exit |
|---|---|---|---|
| `doctor` | `noacg doctor` | **2.4 s** | 0 |
| `types` | `noacg types` | **1.7 s** | 0 |
| `scaffold` | `noacg scaffold --type scoreboard --design neutral --name "Football scoreboard" --out ./football-scoreboard` | **2.1 s** | 0 |
| `validate` | `noacg validate ./football-scoreboard --screenshots ./shots` | **10.7 s** | 0 |
| `inspect` | `noacg inspect ./football-scoreboard` | **1.9 s** | 0 |
| `screenshot` | `noacg screenshot … --state onair --out ./one-frame.png` | **4.0 s** | 0 |
| `pack` | `noacg pack ./football-scoreboard --out ./walk.noacgpack.json` | **2.0 s** | 0 |
| `whoami` | `noacg whoami` (against `https://noacg.studio`) | **3.8 s** | 0 |
| `save` | `noacg save ./football-scoreboard` against a DEV SERVER | **0.3 s** | 1, refused |

**24.8 seconds of tool time** for the seven authoring verbs, of which `validate` is 43%. ALL SEVEN
LAUNCH CHROMIUM - each goes through `BridgeClient.connect()`, which calls `launchBrowser()` before
it opens `/bridge` (`cli/src/bridgeClient.ts:158`), so a browser start is the floor under those
seven rows and not a cost `validate` alone pays. `doctor` launches one of its own on top of that
(`cli/src/commands/doctor.ts:18`) and `login` opens the user's real browser at the consent page
(`cli/src/commands/login.ts:146`). The two rows that are NOT authoring verbs are the ones that show
where the floor comes from: `whoami` never opens a browser, and `save` came back in 0.3 s because
it looks for a key before it connects and refuses without one (`cli/src/commands/save.ts:76-81` -
"the cheapest refusal first: no key means no save, and that answer needs no browser"). What makes `validate` the expensive verb is what it does INSIDE
its browser: it runs the gate, drives the bench and writes three 1920x1080 frames, and it is the
verb an author runs most. The other six are a browser start plus a bridge round trip. Nothing in
the door needed a retry, and no verb sat silent for longer than it worked.

### The leg to a player

The graphic went on air through the package's own fallback player, which is the route
`GETTING-ON-AIR.md` names for anyone with no playout host in the room: serve the package folder
over any local http address, open the graphic's `.html` in one tab and `controlpanel.html` in
another, drive it from there. Measured the same day, immediately after `pack`:

| Step | Result |
|---|---|
| serve the folder (a 30-line static server, port 8123) | the panel found the graphic and reported `connected: spx-control-football` |
| **Play** | the graphic came on air - root opacity 0 -> 1, state `main: Off` -> `Enter` |
| **Goal A** (an operator button the type's machine declares) | `HOME 0 AWAY 0` -> `HOME 1 AWAY 0` |
| **Stop** | state back to `main: Off`, the exit animation ran |

That leg took about six minutes of wall clock as walked, and that number is honest but not
useful: two of those minutes were my own browser tooling losing a tab and a stale element
reference. The product steps are three, and each is seconds.

### What could NOT be walked, and why

- **`save` stopped twice on this machine, and neither wall is the one you would guess.** The
  route is served: `vite.config.ts` registers `meApiPlugin()`, which `ssrLoadModule`s the real
  `api/me/[...path].ts`, so `POST /api/me/graphics` answers on the dev server. What the walk hit
  was, in order: (1) **the CLI's key store is per ORIGIN** (`cli/src/auth.ts`), and the machine
  held a key for `https://noacg.studio` and none for `http://localhost:5290`, so `save` refused
  client-side in 0.3 s - *"Not logged in to http://localhost:5290 - run `noacg login` first…
  No account? Zip the package and use the studio's Import door."*; and (2) had it been logged in,
  the endpoint answers **503** `{"code":"unavailable","message":"This NoaCG has no account
  backend, so there is no library to save into here."}` (measured with `curl` the same day),
  because a LINKED WORKTREE has no `.env.local` - the file is per checkout and gitignored. So the
  wall is a local backend, not the architecture, and a checkout that carries the env can walk the
  whole line. **What is true either way is that the README's Use block ends on a line a fresh
  local walk cannot run**, which is worth knowing before anyone times themselves against it. The
  local route the CLI itself points at is the Import door, which `noacg pack` also names.
- **`save` against `https://noacg.studio` was not run in this walk.** A valid key was held
  (`whoami` above), but writing into the owner's live library from an unattended session is a
  remote account write, and this session's permission gate refused it. The client half of that
  path is what `cli/test/smoke.test.mjs` covers; the server half is `docs/AGENT_SAVE.md`.
- **The studio's own production output URL** (`/output?production=<slug>`) needs a published
  production, which needs the backend. Same wall as `save`.

### What the walk found

Three things, in the order a stranger meets them:

1. **An unquoted flag value was swallowed in silence.** `--name Football scoreboard` (no quotes)
   left "scoreboard" as a stray word, and `scaffold` ignored it: the graphic came out named
   "Football", in its `<title>`, its SPX description and its file names, with nothing said. The
   same hole was open on `save`, where that name goes into the user's LIBRARY. Fixed on the same
   branch: `refuseStrayArgs` (`cli/src/output.ts`) refuses a word past what a verb takes and
   names the word to quote. **Two more victims turned up in 0.3.1** and are fixed the same way:
   `login --name My Laptop` named the machine's key "My" on the consent page and in Settings,
   which is the name the user later revokes by; and `caspar play --url … 1 20` dropped the two
   words and put the production on the DEFAULT channel and layer. So the grammar today is
   complete: `scaffold` / `login` / `logout` / `whoami` / `doctor` / `types` / `mcp` take no
   argument, `save` / `validate` / `inspect` / `screenshot` / `docs` take one, every `caspar`
   sub-command takes none, and the two deliberate exceptions are `pack` (any number of packages)
   and `caspar send` (its words are the AMCP command). `pack` checks every package path before the
   browser starts instead, so an unquoted `--name My Pack` is refused with "Pack" named and the
   quoted form shown. The refusal offers the quoting that fixes
   it wherever a value on that verb can hold a space - the package path of `inspect`,
   `validate`, `screenshot` and `coverage` included, so an unquoted `C:\My Shots\frame.png` is
   told to quote, not to drop a word (#769). A verb that takes only flags says to drop the word,
   and one whose single argument is a word (`docs`, `status`) says it takes one argument,
   because "needs quotes" sends an operator hunting for a value that was never there.
   Pinned by `cli/test/unit.test.mjs`.
2. **`noacg types` printed lines up to 354 characters**, 67 rows of them, which no terminal shows.
   **Fixed in 0.3.1**: `typesTable()` (`cli/src/commands/types.ts`) reads the terminal width,
   keeps `type` and `neutral` whole because those are the columns a reader chooses by, and splits
   the rest across fields, events and designs in proportion to their natural widths, cutting at an
   item boundary with the dropped count (`+7`) rather than mid-key. From 30 columns up to the
   200-column cap no line is wider than the terminal, an id longer than the terminal aside: when the type id leaves the three lists less room than
   their headers, as at 40 columns or from a 27-character id, each type is stacked instead, its
   id whole and each list on its own line (#769). **A pipe has no width and so gets the full table, unelided** - the
   skill sends an agent to bare `noacg types` for the design id it then scaffolds with, and an
   agent's stdout is always a pipe, so a guessed width would hide what it was sent to read.
   Pinned by `cli/test/types-table.test.mjs`, which asserts the fit and the column alignment at
   80, 100 and 160, and that no width elides nothing.
3. **Three of six neutral scaffolds warn on their own bench.** STILL OPEN - it is a studio
   template fault rather than a CLI one, and the fix has to start from a reproduction because the
   obvious cause is already ruled out. Filed:
   [issue #770](https://github.com/NoaCG/NoaCG-Studio/issues/770).

One documentation fix came out of it too: `cli/README.md` told the reader to edit
`football-scoreboard.html`, and the file the scaffold writes is `football_scoreboard.html` - the
html is named after the GRAPHIC, not the folder.

### The second walk, 2026-09-15: two authored machines, and the last hop timed

The 2026-09-09 walk scaffolded from a TYPE and stopped short of a player. The second one authored
both machines by hand against the shipped skill and carried them all the way onto the in-app
production page, so the untimed last hop above now has a number. The verbs came in at the same
cost - `doctor` 2.1 s, `types` 1.7 s, `scaffold` 1.8-1.9 s, `validate --screenshots` 11.2 s,
`inspect` 1.8 s, `screenshot` 4.0 s, `pack` 1.9 s, `save` refused in 0.3 s for want of a key - and
**the operator's minute measured 56 seconds**, agent-driven, which is an upper bound on the
product rather than a producer's pace. It found five defects: two were fixed on the spot (the
transport-verb column is pinned by `e2e/agent-made-graphics.spec.ts`) and three were filed under
`docs/backlog/`. The fixture both graphics ship as is `e2e/fixtures/agent-made/`.

## The skill (`cli/skill/noacg-graphic/`)

The contract TEXT, carried by all three entrances - not a fourth thing to install and not an
entrance of its own. Contract-only by default: the SPX/NoaCG runtime contract (definition + DataFields, `fN` ->
`id="fN"`, `play/stop/update/next`, ES5, GSAP only, relative references), the EDITABILITY contract
(the structure spine `.<prefix> > .<prefix>-box > .<prefix>-mask > span#fN`, the `:root`
variables, the marked ANIMATION region with its NOACG_ANIM data and the interpreter you never
edit), the package anatomy, the OGraf contract, the control verbs and the two markup conventions
the control layer reads (`.<prefix>-clock` + `data-count`/`data-start`; A/B side tokens), and a
glossary of WHAT THE VALIDATOR MEASURES so a finding is understood. The loop it teaches:
(optionally `types` / `scaffold` when the graphic needs a type's machine or a chassis saves work)
-> author the way the agent normally works -> `validate` (+ screenshots) until clean -> `save`.
The one content rule: content an operator or another broadcaster would change is a field;
decoration and genuinely fixed semantic labels may stay static; never bake event-specific
content. With a design skill active, NoaCG's rules bind only for correctness, editability,
compatibility and playout; page/responsive/mobile guidance does not apply to a fixed 1920x1080
frame.

**Design (owner decision D1, 2026-10-02, `docs/work-specs/plugin-design-quality/spec.md`).** By
default the agent designs freely: the default skill carries no house look, no taste rules, no
motion durations and no design step in its loop. NoaCG's half is everything around the artwork,
and the skill teaches it in "Fields and behaviour": what the operator changes during the show
versus sets once, set-once words as `hidden` word sources off the operator page, counters as
numbers, defaults that are a safe sample or empty, and five worked behaviour patterns in
`references/contract.md` §5e. Taste is two OPT-IN tools, both off unless asked for:

- **Critique and improve** (`references/critique.md`): render, judge against the brief and the
  paid-asset bar (questions drawn from `docs/DESIGN_LANGUAGE.md` §9), change what matters, show
  before and after. On when the user asks ("critique my graphic") or passes
  `/noacg:graphic --critique <folder>`; the agent may offer it in one sentence.
- **NoaCG's design guidelines** (`references/design-notes.md`): the catalog's own rules, with
  `docs/DESIGN_LANGUAGE.md`'s floors. On when the user asks, passes `/noacg:graphic --guidelines`,
  or their own `CLAUDE.md` / `AGENTS.md` carries the line `NoaCG design guidelines: on`.

Both switches are words first because Codex loads the skill and not the command; both ride the
one skill and the one command the plugin already had, so the always-on cost is unchanged (~155
tokens by `claude plugin details`, measured before and after; a separate user-only command was
measured at ~179 and dropped). `cli/test/unit.test.mjs` pins the fields-and-behaviour rules, the
absence of house rules from the default text and loop, both tools' off-by-default wording, and
the plugin's one-skill, one-command shape with description ceilings. The first runs per arm, in
Claude and Codex, are in `docs/work-specs/plugin-design-quality/evidence/`.

**Since 0.3.2 the skill also teaches an AUTHORED machine** (`references/contract.md` §5), which
closes the gap `docs/CONTROL_PANEL_ANY_GRAPHIC.md` §2c measured: the gates had been armed since
2026-08-27 and the skill was the only thing still calling it a later capability. A type's machine
stays the default and the first thing §5 says. When none fits, §5 gives the five declarations
(fields with kinds, the machine, `machine.controls`, `calls` into the template's own JS outside
the marked region, reported fields a data-only host writes), a worked machine with its controls
block, and the three gates as steps 3 and 4 of the loop - validate with the machine checks and the
bench, then `inspect` with the buttons SHOWN to the user. The gate words are pinned by
`cli/test/unit.test.mjs`, which CI runs, so a rewrite that drops one fails there rather than on
air.
The SPX definition's `steps` is derived, `defaultPath.length - 1` (`spxSteps`): the bridge's
`normalize` re-derives it for a package edited on disk, `validate` reports the rewrite on a
`Steps:` line and on the html it changed, and the OGraf `stepCount` is generated from it.

The canonical source is the one under `cli/skill/`; the in-repo dogfooding adapters
(`.agent-workflows/noacg-graphic.md`, `.claude/skills/noacg-graphic/`, `.agents/skills/noacg-graphic/`)
and every shipped copy (npm, the Claude Code plugin, the Codex skill) are generated from it by
`cli/scripts/build-skill.mjs` - never hand-copied.

## Distribution (one source, every shipped copy generated)

**The npm package is `@noacg/cli`, SCOPED, and cannot be unscoped.** npm's typosquatting filter
refuses to create an unscoped `noacg` - it is judged too similar to the long-established `nock`:

```
403 Forbidden - PUT https://registry.npmjs.org/noacg
Package name too similar to existing package nock; try renaming your package to ...
```

Worth knowing before anyone "fixes" this back: `npm view noacg` returns **404**, so the name looks
free and only the write reveals it is not. The scope is exempt from that filter. The **bin name is
still `noacg`**, so nothing a user types changes - only the install identifier does, which is why
the docs say `npx @noacg/cli` but every command line says `noacg`.

**`cli/` is Apache-2.0. The rest of the repository is AGPL-3.0-only.** That split is deliberate
and should not be "tidied" back into one licence (owner decision, 2026-08-25).

The AGPL exists to stop the hosted application being taken proprietary and run as a competing
NoaCG cloud. That threat lives in the web app, and the app's licence guards it. This package is a
CLIENT - a tool an outside agent installs to talk to a deployment - so copyleft here protects
nothing and costs real installs: organisations run automated dependency-licence policies that
block or flag AGPL on sight, without distinguishing a tool you EXECUTE from a library you LINK.
Since adoption is the goal for this surface and no revenue depends on it, permissive wins.
Apache-2.0 over MIT for the explicit patent grant and trademark clarity, which is what enterprise
review treats as safest.

The split is clean because `cli/` imports nothing from `src/` - it drives the deployment over the
bridge page instead - and every dependency is permissive (MCP SDK MIT, playwright-core Apache-2.0,
zod MIT, jszip MIT-or-GPL). `cli/LICENSE` and the `license` field in `cli/package.json` and both
plugin manifests must stay in step; a published version's licence is frozen in the registry, so
this had to be right BEFORE the first publish rather than after.

Every channel below ships the same one artifact; what differs is which entrance it opens.

| Channel | What ships | Install |
|---|---|---|
| **npm** `@noacg/cli` (`cli/`) | the NoaCG CLI (`dist/`, which is the terminal AND the MCP server), the skill (`skill/` IS `cli/skill/noacg-graphic/`), README, LICENSE | `npx @noacg/cli <cmd>` / `npm i -g @noacg/cli` |
| **Claude Code plugin** `noacg` (`cli/plugin/`, marketplace `noacg-studio` = root `.claude-plugin/marketplace.json`) | the skill copy, named `graphic` so it is `/noacg:graphic` - NO server; the skill drives the CLI from the terminal | in a session (2.1.275+) `/plugin install noacg --marketplace NoaCG/NoaCG-Studio`; from a shell `claude plugin marketplace add NoaCG/NoaCG-Studio` then `claude plugin install noacg@noacg-studio`; from a clone `claude plugin marketplace add ./`, or for one session `claude --plugin-dir ./cli/plugin` |
| **Claude Code plugin** `noacg-mcp` (`cli/plugin-mcp/`, same marketplace) - OPTIONAL | `.mcp.json` running `node mcp-server.mjs`, the launcher that resolves `@noacg/cli` and imports it in-process (npx in-process as the zero-install fallback) | in a session `/plugin install noacg-mcp --marketplace NoaCG/NoaCG-Studio`; from a shell `claude plugin install noacg-mcp@noacg-studio`; for one session `--plugin-dir ./cli/plugin-mcp` with `NOACG_CLI=<checkout>/cli/dist/index.js` |
| **Codex** (`.codex-plugin/plugin.json` in each plugin directory, the same `skills/`, the same root marketplace) | the whole plugin directory: the skill copy (`noacg`), or `.mcp.json` (`noacg-mcp`) | `codex plugin marketplace add NoaCG/NoaCG-Studio --sparse .claude-plugin --sparse cli` then `codex plugin add noacg@noacg-studio` (and `noacg-mcp@noacg-studio` for the server) |
| **Antigravity** | the skill folder, copied to `~/.gemini/config/skills/noacg-graphic/` by the CLI | `npx -y @noacg/cli@latest skill install antigravity` |
| **In-repo dogfooding** | the thin adapter triple (`.agent-workflows/noacg-graphic.md`, `.claude/skills/`, `.agents/skills/`) - POINTERS at the source | already there |

**The session prompt has one source**, `scripts/agent-prompt.mjs` (since 2026-10-15). It runs
the CLI through `npx -y @noacg/cli@<cli/package.json version>` in the session already open, so it
needs no plugin; it connects the account before the brief and asks for every graphic to be saved
to the library with its link. The build renders it into Downloads (`/tools#cli-prompt`) and the
docs (`/docs#agent-install`) inside the agent routes, the studio card shows it from the same
words (`src/docs/agentRoutes.ts`), and `scripts/agent-prompt.test.mjs` holds it to 80 words.

**One way in per agent, one source** (since 2026-12-14, #3407): `src/docs/agentRoutes.ts` holds
the short steps a newcomer reads after picking Claude Code, Codex or another agent - the plugin
install for the first two, the paste-in prompt for the third and one click from the others. The
Tools page (`/tools#cli`) and the docs (`/docs#agent-install`) render it at build, and the studio's
Create with AI card (`AgentRouteCard.tsx`) maps the same data, so the three show the same steps.
`scripts/agent-routes.test.mjs` fails when one of its commands is not in the table above, or when
a page or the card writes a command of its own. The docs' Reference (`docs.html#agent-setup`)
still lists every command one by one; a change to the marketplace name, the plugin name or a
command updates it and the routes in the same commit.

**Every guide a person reads leads with the one-command install** (since 2026-10-02):
`/plugin install noacg --marketplace NoaCG/NoaCG-Studio`, typed in a Claude Code session, adds the
marketplace after asking, then installs (Claude Code 2.1.275 or later; the shell's `claude plugin
install` has no such option). Two places keep the shell pair on purpose: the paste-to-agent prompt,
because the agent runs its commands in a shell and cannot type a slash command, and the "from a
terminal or a setup script" line beside each one-command form. Codex has no one-command form:
`codex plugin add --marketplace` takes the name of a marketplace already added, not a source
(codex-cli 0.161).

**Codex's marketplace add carries `--sparse .claude-plugin --sparse cli`** (since 2026-12-25).
Codex downloads the marketplace again whenever `main` has moved, and stops an update at 30 seconds,
keeping the old plugin. The whole repository is about 11,000 files; the two folders hold everything
the plugins need. The first `add` has no such limit, so a full download can work once and then fail every
update. Codex refuses to add the marketplace again with other folders until it is removed, so
`doctor` prints remove, add and install for a Codex plugin that is behind. Claude Code allows 120
seconds and fetches only what changed, so its commands stay as they are.

**Codex reads the SAME root marketplace manifest** (measured 2026-08-27, `codex plugin`): a
`codex plugin marketplace add` of either `NoaCG/NoaCG-Studio` or a local checkout resolves the
marketplace name `noacg-studio` out of `.claude-plugin/marketplace.json`, and `codex plugin add
noacg@noacg-studio` copies the whole `cli/plugin/` directory to
`~/.codex/plugins/cache/noacg-studio/noacg/<version>/` - skill, command and (when the plugin
still carried it) `.mcp.json` alike. `codex mcp list` then showed the `noacg` server as enabled
with **no `[mcp_servers.noacg]` block in `~/.codex/config.toml`**, which is how you can tell the
plugin is what registered it: remove the plugin and the row disappears. Since 2026-09-02 the
server lives in the `noacg-mcp` plugin, and **the split is re-verified on Codex as of 2026-09-10**,
on a clean `CODEX_HOME`. In order: `codex plugin add noacg@noacg-studio` alone leaves `codex mcp
list` EMPTY, which is the whole point of the split; `codex plugin add noacg-mcp@noacg-studio` then
copies `cli/plugin-mcp/` to `~/.codex/plugins/cache/noacg-studio/noacg-mcp/<version>/`, `.mcp.json`
and all, and `codex mcp list` shows `noacg` -> `node ${CLAUDE_PLUGIN_ROOT}/mcp-server.mjs` as
enabled with only `[plugins."noacg-mcp@noacg-studio"] enabled = true` written to `config.toml`.
Driven over stdio with `CLAUDE_PLUGIN_ROOT` set to that cache directory, the server answers
`initialize` and `tools/list` with the single `noacg` tool. So the manual skill copy and the
separate `codex mcp add` that this document used to require are both gone, and Codex now installs
in the same two commands as Claude Code. The `.codex-plugin/plugin.json` manifest carries the
Codex-side interface metadata; the marketplace entry it is found through is the Claude one.
Nothing shrinks the CLAUDE side below two commands: `claude plugin install` resolves `plugin@marketplace` only against a marketplace that is
already configured, and a repo shorthand in that position fails with *"Plugin "noacg" not found in
marketplace "NoaCG/NoaCG-Studio""*.

`cli/scripts/build-skill.mjs` writes every generated copy from `cli/skill/noacg-graphic/` and stamps
the npm version onto the four plugin manifests (two plugins, a Claude Code and a Codex manifest
each) and both marketplace entries; `npm run build` runs it in `--check` mode and fails on drift
(a deleted reference must vanish from the copy too).

### What a session pays

The owner's ask (2026-09-02): "if people want to use my CLI tool, it can't be heavy - it should
be minimal and only used when they are creating graphics", and later the same day, "installing
NoaCG should not noticeably consume or pollute a user's context window during normal Claude Code
work. If it does, that will eventually become a reason for people to uninstall it." A plugin that
declares an MCP server costs an unrelated session in two currencies, and they are different
problems: **context** (every tool's schema, the skill's description (and a command's, while the plugin had one)
sit in the system prompt of every session where the plugin is enabled, read on every turn) and
**RAM** (the server process starts at session start and stays for the life of the session).

**Method** (2026-09-02, Node v24.13.0, Windows 10). Tokens: the exact text a client renders was
captured - the `tools/list` answer as one `{"description","name","parameters"}` object per tool,
and the skill and command lines as Claude Code lists them - and counted with two public BPE
tokenizers, o200k and cl100k, which agree within 4%. Claude's own tokenizer is not public and the
API count needs a logged-in `claude` (this machine's had expired: `claude auth status` said
`loggedIn: false`), so the o200k number is what is reported; `claude plugin details
noacg@noacg-studio` gives Claude Code's own estimate for the skill and command (~180, and "tool
schemas resolved at runtime; not counted"). RAM: the launcher spawned exactly as Claude Code
spawns it (`node mcp-server.mjs`, stdio), an MCP client performing the same `initialize` +
`tools/list` handshake, 20 s of settle, then `Get-Process` private bytes and working set. A bare
idle `node` measures 20 MB private / 44 MB working set by the same method; an MCP SDK server
with one trivial tool and nothing else loaded, 34 MB.

| | before (2026-09-02 morning) | after |
|---|---|---|
| tool schemas in the system prompt | 7 tools, 4,897 chars, **1,162 tokens** | 1 tool, 2,434 chars, **590 tokens** - and 0 unless the optional `noacg-mcp` plugin is installed |
| skill + command descriptions | 729 chars, **194 tokens** | 535 chars, **151 tokens** |
| always-on context, `noacg` plugin alone | **~1,356 tokens** | **~151 tokens** (89% less) |
| always-on context, with `noacg-mcp` too | ~1,356 tokens | ~741 tokens (45% less) |
| resident processes, `noacg` plugin alone | 1 | **0** |
| private bytes of the server at 20 s | 37 MB (local build); **83 MB on the published 0.2.0**, which still loads Playwright eagerly | 0 with `noacg` alone; 37 MB with `noacg-mcp` |
| working set at 20 s | 61 MB (local) / 110 MB (0.2.0) | 0 / 66 MB |
| server ready (initialize + tools/list) | 352 ms (local) / 923 ms (0.2.0) | 0 / 363 ms |

Two facts about the context number, both of which change what "small" means. Claude Code
2.1.232+ has tool search on by default, which lists MCP tools by NAME in the system prompt and
loads the schema on demand; the docs do not say at what size it kicks in, and a session whose
only MCP server is this one is well under any plausible threshold, so the full-schema number is
the honest one for the plugin's target user (under deferral the seven names alone cost about 90
tokens; the one name about 13). And the Anthropic tokenizer will not give exactly 590 or 151; it
will be within the spread of the two public tokenizers (o200k 590 / cl100k 568) rather than off
by a factor.

Since then the one tool has grown with its verbs. Measured 2026-10-02 the same way (the rendered
`tools/list` object, in characters): 2,771 with `pack`, and 3,109 once `screenshot` took `events`,
`at` and `background` and `validate` took `background`, about 750 tokens at the ratio measured
above (not re-tokenized). The ceiling moved from 2,800 to 3,400 with it; since 2026-12-24 it warns instead of failing
(`cli/scripts/tool-schema-size.mjs`). On 2026-12-23 `screenshot` took `screenshots` (a frame per press)
under the same ceiling: five words went from the verb list, and the schema is 3,390 characters.

On 2026-10-14 the command went: the plugin's skill copy is named `graphic`, which Claude Code
lists as `/noacg:graphic`, and its description went from 483 to 254 characters with the triggers
kept. One listing entry instead of two; the ceiling is pinned in `cli/test/unit.test.mjs`.

**What changed, and why the split rather than a lazy start.** The seven tools became one
(`cli/src/mcp.ts`; every description one line about dispatch, a character ceiling on the rendered
schema pinned by `cli/test/mcp.test.mjs`), the skill description was cut with every trigger
phrase kept, and the server moved out of the `noacg` plugin into the optional `noacg-mcp`. "Do
not run at all until needed" is not available for a stdio server today, and the evidence:

- Claude Code starts a plugin's stdio MCP servers at session start, for every session where the
  plugin is enabled, and documents no lazy, deferred or on-first-call start for them
  (code.claude.com/docs/en/mcp: "At session startup, Claude Code connects the servers for enabled
  plugins automatically"). The one lazy mechanism that exists, the discovery cache
  (`MCP_DISCOVERY_CACHE=1`, 2.1.221+, "connects the server the first time Claude calls one of the
  server's tools"), is for HTTP/SSE servers only. **The upstream change that would let the server
  move back into the `noacg` plugin is that same cache for stdio servers**: remember the last
  `tools/list`, spawn on first call. Worth asking for; not something to wait for.
- A plugin cannot ship a server disabled by default. `enabledMcpjsonServers` and
  `disabledMcpjsonServers` apply to a project's own `.mcp.json`, not to plugin-declared servers;
  a plugin's `defaultEnabled: false` disables the whole plugin, skill included.
- A skill cannot declare or start a server, and nothing connects a new server mid-session
  without the user choosing Reconnect in `/mcp`.
- A server that exits when it is not wanted (start, look at the cwd, quit) would show as a
  failed server in every unrelated session, which is worse than the cost it removes.

What IS expressible today is what shipped: the skill drives the terminal entrance, which the
agent already has, and the MCP entrance is opt-in - the `noacg-mcp` plugin for "in every
session", or a project's own `.mcp.json` for "in exactly the sessions about graphics". The price
of the terminal path is a browser launch per verb: `noacg types` against the hosted bridge
measures 2.0 s cold, `noacg docs contract` 0.4 s with no browser. The agent-round bench
(`scripts/agent-round-bench.mjs`) has driven every one of its cells through that same terminal
path since 2026-08-27, so it is the proven road, not the fallback.

**Still open**, in order of value: the Anthropic token count once a machine has `claude login`
(re-capture the rendered text with any MCP client's `tools/list`; expect the same ratio); the MCP
SDK's 14 of the 37 MB, which a
hand-written JSON-RPC stdio server near the 20 MB floor would remove along with two dependencies,
worth it only once `noacg-mcp` has users; and the
MCP verbs `scaffold`, `inspect` and `screenshot`, which still re-implement the terminal commands'
package-open sequence rather than sharing a core the way `save` and the regenerate step now do
(`scaffold` also round-trips typed input through the flag grammar, so `--size-scale`,
`--type-scale`, `--fps` and `--resolution` are not reachable over MCP and a value beginning with
`--` is swallowed). The adapter
triple is guarded by `scripts/check-shared-instructions.mjs` and never generated.

**Closed: a stale GLOBAL install used to win over npx, silently.** This is what the old "until
0.3.0 is published" worry turned into. 0.3.0 has been on npm since 2026-09-05, so a fresh machine
gets it - measured 2026-09-10, `mcp-server.mjs` with no `@noacg/cli` on the box falls back to npx,
says so on stderr, and answers `tools/list` with the single `noacg` tool. But `resolveCli()`
prefers an installed copy over npx ON PURPOSE, to avoid npx's per-session cost, and it walks `PATH`
to find one. So a machine that ever ran `npm i -g @noacg/cli` kept that version with nothing on
screen saying so. On this laptop the global was **0.2.0** as of 2026-09-10, and the same probe
against it returned the old **seven-tool** shape from the 83 MB server. `npm i -g
@noacg/cli@latest` on 2026-09-16 brought this laptop to 0.3.3; the paragraph below covers the
actual fix, which is the warning rather than the one-time install.

What made it hard to notice is which `doctor` you are told to run. `doctor` prints
`cliVersion()`, the version of the copy EXECUTING it (`cli/src/commands/doctor.ts`), so a bare
`noacg doctor` off a stale global does print 0.2.0 and would give the game away. But the docs
prompt and this page both say `npx -y @noacg/cli doctor`, which fetches `latest` and reports THAT,
while the MCP server goes on importing the global. The check everyone is told to run was the one
that could not see the problem.

**Closed 2026-09-16, in `cli/plugin-mcp/mcp-server.mjs`.** The resolved copy's own version is now
compared, off the startup critical path, against npm's `latest` (a cached registry read, once a
day, 1.5 s timeout, never blocks startup or fails loudly offline) and a mismatch prints on the same
stderr channel the npx-fallback notice already uses: `the installed @noacg/cli is 0.2.0; npm's
latest is 0.3.3. Run npm i -g @noacg/cli@latest to update it.` The check runs only when `resolveCli`
did NOT return the `NOACG_CLI` override path (a checkout under development is expected to differ
from `latest`) - checking merely whether the env var is SET would miss a stale or deleted override
falling through to a real resolve. The cache write is write-then-rename, because several
`noacg-mcp` processes across this repo's own concurrent worktrees can race the same file past its
day-old TTL, and `NOACG_CLI_LATEST_CACHE_FILE` lets a diagnostic run point at a scratch file instead
of the one every session on the machine shares. What was
[`docs/backlog/a-stale-global-cli-wins-over-npx-silently.md`](https://github.com/NoaCG/NoaCG-Studio/blob/d5a9a86b2d57970eec0946f8664757b163357c72/docs/backlog/a-stale-global-cli-wins-over-npx-silently.md) is closed on that fix.

**Extended 2026-09-17 to the entrance people are actually told to run.** The registry read now
lives in `cli/src/npmLatest.mjs`, and `cli/plugin-mcp/npm-latest.mjs` is a generated byte-identical
copy of it (`cli/scripts/build-skill.mjs`, whose `--check` fails on drift) - a copy rather than an
import from the resolved CLI, because a 0.2.0 that predates the check is exactly the copy it exists
to warn about, so the checker has to be the component that is current. `noacg doctor` runs the same
read (started before the browser launch, so it costs no wall clock) and prints an `update` line when
the CLI executing it is BEHIND `latest` - `isBehind`, not `!==`, so a checkout built ahead of the
published version says nothing. The launcher's own text, cache, timeout and its skip on the
`NOACG_CLI` override are untouched.

**Superseded 2026-10-09 for the launcher (#842).** A plugin in Claude's directory must run an
exact, reviewed CLI version, so `mcp-server.mjs` no longer asks npm anything and the generated
`npm-latest.mjs` copy is gone. The launcher imports an installed CLI only at exactly its plugin's
version; a stale or newer one is named on stderr and skipped for `npx -y @noacg/cli@<that
version>` (`docs/work-specs/agent-toolkit-distribution/spec.md`). So `doctor` (#863) tells a
user with a `noacg` or `noacg-mcp` plugin installed to run `npm i -g @noacg/cli@<the plugin's
version>`, the launcher's when both are installed, and names a newer plugin on its own line. The
`latest` advice above is kept only for a machine with no plugin.

`doctor` still does not separately name what `resolveCli()` would pick; that half of the file's
proposal is still undecided, not done. What it DOES now name is the skill - below.

### The installed skill can be older than everything else

A Claude Code or Codex marketplace does not update itself by default (Claude Code turns
auto-update on only for Anthropic's own marketplaces; a user can turn it on for `noacg-studio` in
`/plugin`, **Marketplaces**), and a plugin installed once keeps the skill text it shipped with. Measured on this laptop 2026-09-16: `noacg@noacg-studio` at **0.2.0**
against a marketplace shipping 0.3.3, a `SKILL.md` eleven lines shorter than the repository's, and
nothing anywhere saying so - the person most exposed being whoever installed earliest.
[`docs/backlog/nothing-tells-a-user-their-installed-noacg-plugin-is-stale.md`](https://github.com/NoaCG/NoaCG-Studio/blob/745c6f2dcd9ce5e82cc6655c652e08f0568800fd/docs/backlog/nothing-tells-a-user-their-installed-noacg-plugin-is-stale.md) has the full reading.

`noacg doctor` closes that on 2026-09-17 (`cli/src/skillVersion.ts`). It finds every installed copy
of the skill on the machine and prints one that disagrees with the CLI running, with the exact
command that fixes it:

```
skill plugin 0.2.0 in Claude Code, but this CLI ships 0.3.3 - an installed plugin never updates itself
             run: claude plugin marketplace update noacg-studio
             then: claude plugin update noacg@noacg-studio
```

When exactly one agent is recognised (`askingAgent`), a plugin of another agent gets one line that starts with `other agent`
instead, without the commands: told as its own, an agent in Antigravity passed Claude Code's old plugin on to its user (#5097).

The version is read from the plugin manifest lying beside the skill on disk, and from nowhere else.
The alternative the backlog names - have the skill's own command lines pass the version they were
loaded from - was rejected because the skill text would then have to carry its version, so the check
could only fire for people who had ALREADY updated to a version carrying it, which is everyone
except the ones it is for. Reading the manifest works on the stale install that exists today.

A session can also follow a copy of the skill in a skills folder rather than the plugin's, which
is how the setup and the cold-start trials hand it over. Three trial agents given a current
project copy read the old plugin's row as their own skill being out of date (issue #769). So
`doctor` also prints every such copy a session started in the current directory loads - the
project `.claude/skills` and `.agents/skills` folders up the tree, then the personal ones - with
the CLI version its text pins, current or not, and labels the plugin's row `skill plugin`:

```
skill folder 0.12.4 for Claude Code sessions started here: /work/show/.claude/skills/noacg-graphic
```

It also refuses to guess, in all three ways it could: no manifest beside the skill (a hand-copied
`~/.codex/skills/noacg-graphic/`) means no claim, a cache directory's NAME is never used as a
version, and a plugin with two versions cached and no install record naming the active one is
ambiguous and therefore silent. The harness is named on the line rather than inferred from the
environment - a subprocess cannot tell which agent invoked it (this laptop's sessions carry both
`CLAUDECODE` and `CODEX_*`), and a wrong guess would print the wrong update command.
`noacg operate ask` does name the agent when it finds exactly one (`askingAgent` in `cli/src/commands/operate.ts`), because there the name is only shown.

Verified
2026-08-22: `npm pack --dry-run` = 31 files (dist, skill, package.json, README, LICENSE); the plugin
installed from this repository as a marketplace (`claude plugin install noacg@noacg-studio`) and
`claude plugin details` listed the skill, the command and the MCP server at v0.2.0. **0.2.0 is on
npm** (published by hand 2026-08-25; the registry lists it Apache-2.0 under the `noacg` org), so the
plugin's MCP server starts for anyone - `npx -y @noacg/cli mcp` has something to fetch. Every
version after it is released by the workflow below, not by hand.

### Releasing to npm

The package is published to the **`noacg` organisation** on npm (the account `miwco` owns it), by
**`.github/workflows/release-cli.yml` running in GitHub Actions**. There is no publish token
anywhere - not in `.env`, not on a laptop, not in repository secrets. npm **trusted publishing**
tells npm to trust that one workflow file in this repository, and npm exchanges the run's GitHub
OIDC token for a credential that lives for the length of the publish. Nothing is left to leak,
rotate, or forget to revoke, and a published version carries a signed **provenance** statement
linking it to the commit and the run that built it (automatic for a public repo + public package -
no `--provenance` flag).

**Releasing a version, start to finish:**

1. In `cli/`, run `npm version X.Y.Z --no-git-tag-version`: it moves `cli/package.json` and the lock
   file together, and the workflow refuses a release where they differ. Then run
   `npm --prefix cli run build`. **That second step
   is not optional**: `cli/scripts/build-skill.mjs` stamps the version onto every plugin's two manifests,
   the root marketplace entry and `cli/server.json` (the MCP Registry record, below), and the
   workflow refuses a tree where they disagree. The same build refuses a Codex manifest that breaks
   the OpenAI directory's field limits, and a `server.json` whose `name` is not `cli/package.json`'s
   `mcpName`.
   **Write the version's section in `cli/CHANGELOG.md` in the same commit**, for someone who uses
   the CLI: what was wrong or missing, what it does now, what they have to do. The changelog
   ships in the package, so that section is what the npm page shows.
   `cli/scripts/release-notes.mjs --check` runs in the build and at the top of the release
   workflow, and refuses a version with no section, a stub, a list of pull requests or a
   username.
2. Commit, and land it on `main` the normal way (`/queue-merge`). **Landing it publishes it**
   (owner, 2026-10-08): `release-cli.yml` runs on the push to `main`, sees a version npm does not
   have yet, publishes it with provenance and to the MCP Registry, and tags the commit
   `cli-vX.Y.Z`. A push that changes `cli/package.json` without a new version publishes nothing.
   The version bump in a reviewed pull request is the release decision.
3. Afterwards, prove what was published: `npm run release:cli -- --verify-only`. The full command
   below stays for re-driving a release whose run failed:
   ```bash
   npm run release:cli
   ```
   It reads the version from `cli/package.json` **on `origin/main`**, refuses if any of the eight
   version stamps disagree, if `server.json` and `mcpName` name different servers, if the registry
   already has that version, or if npm's trusted publisher looks stale, tags the commit, pushes,
   watches the run, and then verifies the PUBLISHED package from the registry - version, `latest`,
   the provenance attestation - and installs it with `npx` to ask its own version.
   `npm run release:cli -- --check` does the preflight and stops without touching anything;
   `--check --ref HEAD` asks the same of a branch before it lands.

   **npm accepts a publish asynchronously, and the proof has to wait for it.** The publish PUT
   comes back **202 Accepted** with "Your package is being processed and may take a few minutes to
   become available", so the version is not readable the moment the run goes green. Measured
   releasing 0.3.2 on 2026-09-15: the PUT returned 202 at 12:33:34 UTC, the script's single
   immediate read answered 404, and the version appeared about two minutes later - so the release
   printed `REFUSED - the run was green but @noacg/cli@0.3.2 is not on the registry` about a
   publish that had worked perfectly. That sentence reads as a lost release and it was the
   opposite, which is why the read now polls for six minutes before it refuses. The other half of
   the fix is `npm run release:cli -- --verify-only`: it runs the post-publish proof against a
   version that is ALREADY out and tags nothing, so a race, a dropped connection or a killed
   terminal is answered by re-running the proof rather than by guessing from `npm view`.

   The publisher check is the one the 2026-09-09 failure needed. npm's stored organisation,
   repository and workflow filename cannot be read without an account credential, but the **last
   published version's provenance is public and names the repository and the workflow it accepted**,
   so the script compares this repository against the one npm accepted last time and refuses a
   release into a connection that no longer matches. It runs before every other refusal, so
   `--check` answers on any tree rather than only in the window between a bump and its release. `--publisher-ok` overrides it, for the legitimate case
   where the repository moved and the owner has already re-created the connection.

The run creates **no GitHub Release**: the CLI's home is npm, and the repository's Releases page
belongs to the Companion module (`release-companion.yml`) and NoaCG Bridge, the other product built from this package (`release-bridge.yml`, on a
`bridge-v*` tag; `docs/BRIDGE.md` §6). **Two products for two audiences, two version lines (owner,
2026-10-24):** the CLI is for a creator making graphics with an agent, the Bridge for the operator
connecting NoaCG to a playout system. The CLI's version is `cli/package.json` `version`; the
Bridge's is `bridgeVersion` in the same file, which moves only with a Bridge release, so a CLI
release never touches the Bridge's number or the other way round. "Latest" is resolved per
product: npm's `latest` for the CLI, the newest `bridge-v*` Release (created with
`--latest`) for the Bridge. The public Tools page (`/tools`) reads each one separately and
shows the version of what it links. The Actions tab's
"Run workflow" button is the manual door when a tagged run needs re-driving (untick `dry_run`),
and it is the one route that works from a phone. A real run from that button is tagged like a
pushed release, on the commit npm records for the version. A published version that has no tag
can get one from a run with `distribution_only` ticked and `dry_run` unticked, started from a ref
whose `cli/package.json` still names that version. That run sends nothing to npm or the MCP
Registry. It works only while no workflow file has changed on `main` since the release: GitHub
refuses the workflow's token a tag on a commit whose workflow files differ from `main`'s, and the
job then fails and says so. 0.13.0, released from the button before it tagged, met exactly that
and has no tag; 0.2.0, 0.4.1 and 0.4.2 have none either.

**A session may run this without asking** - owner ruling, 2026-09-05, after publishing 0.3.0 by
hand and observing that a human following an agent's instructions verifies nothing:

> I think you could just release the new versions if I think it's okay so I don't have to do the
> clicking.

That ruling narrows his standing rule about publishing past `main`, **for this path only**,
because this path cannot spend money, holds no credential, and refuses anything that is not already
on `main`. Everything else past `main` still reaches him in the message.

The first session to run it on a machine will hit a permission prompt - the harness classifier
refuses `git push` of a release tag by default, correctly, since that push IS the publish. Answer
it with **"Yes, and don't ask again"**; it is asked once per machine. The checks above are what
replaced the click, so a session that works around a refusal by tagging some other way has removed
the only verification there is.

**A published version can never be taken back.** That is why the preflight is stricter than the
workflow rather than thinner: everything it can refuse locally costs nothing to refuse.

**A rehearsal costs nothing.** Run the workflow from the Actions tab with `dry_run` left checked
(its default): every guard, the install, typecheck, build, the tests and `npm pack --dry-run` run
for real, and the job stops without burning a version. Unchecking `dry_run` publishes - the
same thing a tag push does, for when a tagged run needs re-driving.

**A dry run does not prove a publish will work.** `npm publish --dry-run` never authenticates, so
every credential question is one a rehearsal cannot ask. On 2026-09-09 a dry run went green on every
step three minutes before the real publish failed at the first byte that needed a credential. What a
rehearsal proves is everything up to that point, which is most of the run and worth having.

The packing proof (`npm pack --dry-run`) touches no registry, so it runs whatever state the version
is in. The step after it (`npm publish --dry-run`) is the first that talks to the registry, and it
runs **only when the version is free** - `npm publish --dry-run` refuses a version that already
exists, so on a tree whose version is already published a dry run would otherwise only ever be able
to fail. A real publish always reaches it, because a taken version is refused long before.

**The publish step runs at `NPM_CONFIG_LOGLEVEL: verbose`**, which is the only way the log can say
why a credential was refused. Every path through npm's OIDC exchange logs at `verbose` or quieter
and the default level is `notice`, so at the default a failed exchange prints nothing at all and npm
carries on with the placeholder token setup-node wrote. At `verbose` the log carries one line -
`oidc Successfully retrieved and set token`, or `oidc Failed token exchange request with body
message:` and npm's own reason. It leaks nothing: npm never logs the credential, and redacts auth
material from every level except `notice`.

**What the workflow refuses**, each one a way a release has gone wrong somewhere before:

| Refusal | Why |
|---|---|
| the commit is not an ancestor of `origin/main` | a published version must be a version on main - this is what makes that structural rather than remembered. A dry run downgrades it to a notice, because it publishes nothing and a release change has to be rehearsable before it lands |
| `mcp-publisher validate` rejects `cli/server.json`, or the MCP Registry refuses this workflow's GitHub OIDC sign-in | both are asked before npm, so a registry that would refuse the record is found while nothing is published |
| a `cli-vX.Y.Z` tag that disagrees with `cli/package.json` | a tag naming a version it does not release is always a mistake |
| the version already exists on the registry | npm would refuse too; here the answer is readable and arrives in seconds. A dry run downgrades this to a notice, so a rehearsal is not limited to the window between a bump and its release |
| `build-skill.mjs --check` finds drift, or the build changes a tracked file | the bump was committed without running the generator, so the plugin would advertise the previous version |
| `npm --version` below 11.5.1 | trusted publishing needs it; the workflow upgrades npm and then asserts, because the install succeeding proves nothing about what is on PATH |
| the run is on a fork | `github.repository` is pinned and there is no `pull_request` trigger at all |

`prepack` re-runs the full build, so the `dist/` that is packed is always built from the checkout
being published - a stale local build cannot reach the registry even in principle.

**The MCP Registry.** After npm, the same run publishes `cli/server.json` to the official MCP
Registry (registry.modelcontextprotocol.io) as `io.github.NoaCG/noacg`, the stdio server `noacg mcp`
from `@noacg/cli`. It needs no secret and no person: `mcp-publisher login github-oidc` trades the
run's GitHub OIDC token for a five-minute registry token, and the registry grants a workflow the
namespace `io.github.<repository owner>/*`. The registry then reads the version back from npm and
refuses it unless the package's `mcpName` names the same server, which is why `cli/package.json`
carries `mcpName` and the build checks it against `server.json`. The order inside the run:

1. Before npm, and in a dry run too: install `mcp-publisher` (pinned to a release and its
   SHA-256), `mcp-publisher validate cli/server.json` against the registry, and sign in once, so a
   registry that would refuse us is found while nothing has been published.
2. After `npm publish`: wait until npm serves the version with its `mcpName` (npm answers a publish
   with 202 and serves it about two minutes later), then sign in again and `mcp-publisher publish`,
   five attempts.
3. If that last step fails, npm already holds the version. Re-run the workflow with `dry_run`
   unchecked: "Is the version free?" sees npm has it and the registry does not, skips npm, and
   publishes only the registry record.

A version can be published to the registry once, and the registry is "in preview", so its data can
be reset before general availability. What reads it: aggregators, VS Code and GitHub's MCP registry;
nothing documents Claude Code or Codex reading it. Which directories follow a release on their own,
and which need a person each time, is in `docs/research/agent-marketplaces-2026-10-02/updates.md`.

**The one thing only the owner can do** (a `needs owner` issue), done once and needed again
after any repository move: on npmjs.com → the package → Settings → **Trusted publishing**, a GitHub
Actions publisher with organisation **`NoaCG`**, repository `NoaCG-Studio`, workflow filename
**`release-cli.yml`** (the filename only, not a path), environment left blank, and **allowed actions
including the direct `npm publish`**, not only `npm stage publish`. Every field is case-sensitive and
none can be edited afterwards: a wrong value is fixed by deleting the connection and adding it again,
which npm gates behind a 2FA challenge. `repository.url` in `cli/package.json` must match the GitHub
repository - it does.

That connection stored `miwco` until 2026-09-10, because the repository moved to `NoaCG` on
2026-09-06 (`ea7f569c`) and npm does not follow a move. **It cost 0.3.1 a day and an hour of
forensics**, because a publish npm cannot authenticate fails with a 404 on the PUT naming neither
the repository nor the credential. Both halves of that are now guarded - `npm run release:cli`
refuses before tagging, and the workflow logs the exchange - and the trap is written down as
`root/repository-rename-breaks-npm-trusted-publishing`. The allowed-actions row is the other half
of the same story: since 2026-09-03 npm defaults a fresh connection to staging only, and a
staging-only connection refuses a direct publish in the same unreadable way a missing one does.

**Still outstanding, and also only his:** `NPM_TOKEN` is gone from `.env`, but **both granular
tokens want revoking** in npm account settings. npm is retiring that kind of credential anyway -
since early August 2026 a 2FA-bypass granular token can no longer perform sensitive account
operations, and from around January 2027 it cannot publish at all, only stage a publish for a human
to approve with 2FA (github.blog changelog, 2026-07-08,
`npm-install-time-security-and-gat-bypass2fa-deprecation`). So there is no hand-publish fallback
standing behind the workflow, and there will not be one again.

If the trusted publisher is ever wrong again, the workflow's dry run still passes and a real publish
still fails at the registry call. That failure is safe and repeatable; nothing else about the run
changes.

**Appendix - the manual path (0.2.0, superseded).** 0.2.0 was published by hand: a granular token
in `.env` as `NPM_TOKEN`, read by a gitignored root `.npmrc` holding `_authToken=${NPM_TOKEN}` (an
environment reference, never a literal), with `npm publish` run from `cli/`. **npm does not read
`.env`**, so the variable had to be exported in the publishing shell or the publish failed with a
401 that read like a broken token; a prompt for a one-time code was 2FA rather than an error. That
token bypassed 2FA, expired in 30 days, and could publish as the owner from anywhere it leaked,
which is why it is gone. Keep this paragraph only as the explanation of what the revoked tokens
were for. Also from that first publish: an unscoped package belongs to whoever published it, so
the package was transferred to the `noacg` org in its npm settings afterwards.

## The category-agnostic proof

The playout boundary derives every operator surface from the graphic itself - fields -> inputs,
the machine's operator events -> buttons, nothing from a category (`docs/CONTROL_LAYER.md`,
`src/control/controlModel.ts`). Two acceptance cases pin it for the agent door:
`e2e/ograf-contract.spec.ts` renders the REAL control components from a hand-written third-party
OGraf manifest (semantic keys, custom actions, `stepCount`) through `control/ografContract.ts`,
and drives the Graphic in the host; and a typeless NoaCG graphic (`scaffold --fields`) added to a
production shows an input per field + Take/Update/Next/Out. No application code names either.

## Status

- **P1 (this document's subject):** the bridge page, the dual package, the neutral scaffold, the
  OGraf contract adapter, the CLI core + MCP, the skill. LANDED on the branch, offline-verified:
  `e2e/bridge.spec.ts` + `e2e/ograf-contract.spec.ts`, the CLI smoke (`npm run bench:cli`, six
  tests including the third-party OGraf host and the `save` client path), and the pre-existing
  OGraf conformance, import, export and SVG-import specs all green.
- **P2 (docs/AGENT_SAVE.md):** `save` - a scoped agent key minted through a loopback one-time
  code, the permission vocabulary (`src/entitlements/permissions.ts`), `/api/me/agent-keys` +
  `/api/me/graphics` (the server never executes template code), the consent route, Settings →
  Account → Agent access, and the library->air gates at hosted publish and production export.
  LANDED on its branch; offline-verified by `e2e/agent-access.spec.ts` + `e2e/production-gate.spec.ts`
  and the api unit tests; the live walk is `e2e/configured/agent-access.spec.ts`.
- **P3, part A (distribution):** LANDED on its branch - the one skill generator + check, the
  Claude Code plugin + marketplace entry, the Codex manifest + skill copy, the npm package at
  0.2.0 (`npm pack --dry-run` clean), the plugin installed from the repo marketplace for real; the
  two P1 leftovers closed (the dual package loaded and driven in SuperFlyTV's ograf-server -
  `docs/OGRAF.md` - and the CLI-produced zip walked through the Import door, which also found
  and fixed a PowerShell-backslash zip and the scaffold-name round trip); a typeless graphic
  reads "Custom" in the library; the round's brief bank (`benchmarks/agent/v1/briefs.json`) and
  runner (`scripts/agent-round-bench.mjs`, control mode free, `--run` spends).
- **P3, part B (the measured round): RUN 2026-08-22, blind-read 2026-08-23, decided.** 25/25
  cells validator-clean across arms A-E; the owner could not separate the arms visually and
  called every graphic airable ("so much better than through the Create with AI and the API").
  The verdict (`benchmarks/agent/rounds/2026-08-22/VERDICT.md`): the skill STAYS contract-only
  with free authoring as the default; design-notes stays optional (arm E showed no visible gain,
  arm D none for the highest cost); the one sharpened rule is "actions come from a type" -
  scaffold arms carried the machine every time, free arms shipped state as fields on 4 of 7
  typed-action cells; and all five novel-brief cells authored a WORKING machine from scratch -
  the evidence the Future item "agent-authored machines" was waiting on (owner gate).
- **The round went on air, and that is a SEPARATE event from the blind read above.** On
  **2026-08-23**, after the round was saved to noacg.studio, the owner **ran 7 of the 22 saved
  graphics in a real production**: *"all the graphics I tried work very well… animations work,
  editable fields work, the graphic lives with the length of the text… great stuff."* The blind
  read says expert eyes could not tell agent-made from hand-made; this says seven of them went
  into a production and behaved. Provenance, because it matters here: the quote is a first-hand
  record in the orchestrator's memory store (`owner-walk-agent-round-ux`, recorded the same day,
  `strength: observation`), not a measurement this repository took - it is written down here
  because until 2026-09-09 the strongest real-world evidence the agent door had could not be cited
  by any file. The 22 is independently in `docs/SAVED_CONTENT_MODEL.md` §6 (22 agent-made graphics
  saved into one folder and staged as a production); the 7 rests on the memory entry alone. The
  same walk's product feedback - the library and production UX defects it found - is what that
  entry is mostly about, and none of it was about the graphics.
- **Round two (2026-08-26): one vocabulary, a measured OGraf claim, an entrance with tests.** The
  four names became one artifact and one capability ("One name for each thing" above, applied
  across the CLI, the plugin, the skill's own description and the `/docs` page). The dual
  package's "simultaneously valid" claim stopped resting on a hand walk: the manifest against the
  EBU's published schema files with a mutation-tested ajv harness, and the OGraf half alone -
  sources and `v_noacg` deleted - driven through nine lifecycle actions as a stranger's package
  (both above, and `docs/OGRAF.md`). `docs/OGRAF.md` also gained the practical answer to "how do I
  play a NoaCG production on an OGraf renderer today", which is that NoaCG packages and the
  renderer controls. And the MCP entrance got the offline tests it had never had
  (`cli/test/mcp.test.mjs`), which is what turned the "caspar is not exposed" rule from prose into
  something a build can fail on. Version stayed 0.2.0; nothing was published.
- **0.3.1 (2026-09-09): the first minute, fixed.** 0.3.0 went to npm on 2026-09-05 and the
  time-to-air walk four days later ran the tool as a stranger would. Everything it found in the
  CLI is closed here. `noacg types` fits a terminal instead of printing 354-character lines
  (finding 2 above, and `cli/test/types-table.test.mjs`). The silent stray-word fault that
  `scaffold` and `save` were fixed for turned out to have two more victims, and both are worse
  than the original: `login --name My Laptop` stored the machine's key under the name "My", and
  `caspar play --url … 1 20` sent a production to the default channel and layer without saying
  the two words meant nothing (finding 1 above). The same hole on `doctor`, `docs`, `logout` and
  `whoami` is closed in the same pass. The walk's third finding is a studio template fault rather
  than a CLI one and stays open in the backlog. Nothing about the package's shape, its verbs or
  its output contract changed, so 0.3.1 is a drop-in for anyone on 0.3.0.
- **0.3.3 (2026-09-16): `login` exits.** Against `noacg.studio` on 2026-09-10, `login` minted the
  key, stored it, printed its success line and then sat for 923 s until it was killed. The person
  watching cannot tell that from a login that failed, so the likely reaction is to run it again and
  mint a second key. The cause is a socket, and not the one it looks like: `server.close()` closes
  connections that are IDLE in the HTTP sense, and a browser also opens a speculative connection it
  never sends a request on. That one has no finished message, so it is not idle, survives the close
  and holds the event loop - and nothing times it out, because closing the server also stops the
  interval that enforces `headersTimeout` and `requestTimeout`. `login` now calls
  `closeAllConnections()` beside `close()` on both paths. Measured on Node 24 with a browser-like
  socket held open across the handoff: a successful login exits 0 about 0.3 s after the code
  arrives, and a wait that runs out exits 1 within it with its giving-up line on stdout. Both are
  pinned in `cli/test/unit.test.mjs` and were confirmed red against a build without the fix. The
  300 s timeout was never implicated: a successful handoff cancels that timer by design.
