# Creator engineering and verification notes

## Architecture decisions

Creator is a sibling client of Studio in the same repository. It imports the Studio registry, SPX definition helpers, graphic compiler, animation machinery, output stage, control capabilities, data adapters, validation bench and pack codecs. The delivered graphics contain their HTML, CSS, JS and assets. They work with Creator and the coding agent closed.

[Gui's main process](https://github.com/brijr/gui/tree/a5f7a374436e9dd1b218ca059e2df47e1094188d/src/main) separates chat adapters from its incoming MCP connection. Its project development server supports arbitrary web applications. Creator needs a small local process for native agent programs and revision storage. The UI is built once. Each graphic plays in an isolated frame. There is no forked Gui runtime, externally exposed agent endpoint or Tailscale dependency.

| Boundary | Code and invariant |
| --- | --- |
| Local host | `server.mjs` serves the built UI on loopback. Host, origin and a per-launch request token protect writes. The project root and provider credentials belong to the host. This assumes a trusted computer and trusted local CLI installations. |
| Provider | `providers.mjs` checks CLI installation and sign-in. A coding agent receives instructions and structured project context in a temporary directory. The Codex adapter disables the shell and user configuration. With ChatGPT sign-in and explicit consent it allows local draft tools for a single Canvas graphic. Creator supplies recent chat and draft context on each call. There is no shared session with an independently running CLI. |
| Shared harness | `build.mjs` includes the viewer and motion guidance from the canonical NoaCG CLI skill. `runtime.ts` and `changes.js` import CLI preview selection and tuning functions. New capabilities should go into Studio or the CLI first. Creator adds brief and proposal rules in `guidance.mjs`. The source path bundles the full skill and exposes its references through the docs tool. |
| Graphic changes | Controls, multi-selection and other providers propose structured edits. The client compiles them to native graphic sources using Studio scaffolding, a restricted set of visual style changes and declared fields. Existing operators retain stable event IDs. A custom scaffold supports one to five text fields. The source path can instead create HTML, CSS and JS, or import a trusted editable ZIP. Both go through Studio validation and pack checks. |
| Approval | A proposal is disposable. Only Keep adds it to the saved draft. Deliberate direct actions such as saving a table or assigning a cue pin persist locally. `storage.mjs` writes a temporary revision and claims its version by exclusive file link. Concurrent edits produce a conflict. Unsaved prompts are session state. |
| Test output | `Controls.jsx` uses Studio output stages for Preview and Test output. Inputs and temporary scores are scoped to that test session. Controls invokes Studio's existing commands, machine legality rules and Companion capability mapping. Declared labels edited via `actionLabels.ts` travel in the graphic. Pins are cue pins. Segment folders and the board's responsive arrangement are separate concepts. |
| Handoff | `delivery.ts` writes editable graphic ZIPs or a Studio v1/v3 production pack. Studio owns import, publishing and on-air state. The exported production starts with cues off. Tables supply the current mapped values and binding paths. A connected file, local handle or remote source URL stays with Creator. |

## Bracket evaluation

The original four-team editable package was authored with Codex in a development session using the shared CLI. The recorded session starts at import. The in-app source tools were tested separately with scripted provider responses, including an actual Codex CLI against a local test endpoint. The separate Windows trial covered structured edits. Source authoring through a personal subscription still needs a Windows run. No paid fallback was used in this round.

`src/control/matchBoard.ts` reads a versioned declaration in graphic JS. `scripts/match-board.test.mjs` walks all 64 choices through the first final and tests both reset outcomes and dependent corrections. Creator and Studio share the React board. Repeat results and corrections in Studio and verify Program stays unchanged until Update. Verify ordinary field updates on an independent OGraf host. The exported bracket ran on SuperFlyTV ograf-server at 7a5bc8876. Other renderers remain unqualified.

## What the earlier structured provider trial established

An empty Northern Lights Invitational project received a synthetic spoken lower-third brief through Chromium's microphone capture and live OpenAI transcription. The editable transcript and typed role produced an Anna Smith graphic through Codex. After restarting, a pointer selection and one-field request changed Anna Smith to Aino Koski. The title field stayed intact.

A second brief added a scoreboard, geography quiz, ring countdown and four-step registration graphic. A request from Controls grouped them into Opening and Game, pinned the scoreboard and renamed two actions. A saved roster then supplied Lumi Järvinen and Tournament director. The validation bench reported undersized text. An initial style edit missed the visible role. Creator now passes actual DOM classes and rejects nonexistent selectors. Selecting the role and requesting 25px cleared the last warning. All five graphics passed on the next check.

The downloaded pack installed in a fresh offline Studio instance. Five Takes verified the bound roster, a +1 North button that increments the actual score, a quiz lock, timer pause, adjustment and resume, and Next revealing a registration step. All cues started and ended off. A second empty project used the custom scaffold for a three-line Helsinki announcement. A logo upload also ran through a live agent proposal. Its image bytes matched and discarding it preserved the prior saved revision.

## Regression coverage

- `application.test.mjs` exercises the built client and real server, new and reopened projects, interview, rejection, manual edits, persisted undo and redo, CSV row selection, logo replay, local Take and pack download.
- `controls.test.mjs`, `motion.test.mjs` and `runtime.test.mjs` cover Studio capability dispatch, quiz branches, keyboard behavior, shared test data, segments, full-screen graphics, interrupted loops and real timer callbacks. The runtime suite compiles 76 types and plays ten. The card layout trial fit eight mixed cues at 900 by 680 pixels after compacting single-action cards.
- `delivery.test.mjs` builds an independent eight-graphic fixture and imports it through Studio's actual Productions UI. This includes a full-screen hold, custom text, a logo, Next and layers. It checks the local publication payload and passes the action declarations through the Companion decoder. `actionLabels.test.mjs` checks static renaming, dispatch and Studio profile overrides.
- `data.test.mjs` covers real CSV and XLSX input, reordered headers, stale values, invalid rows and missing files. The Google Sheets tests use controlled responses.
- `server.test.mjs`, `providers.test.mjs` and `voice.test.mjs` test concurrency, interrupted writes, request checks, explicit billing consent, command-line protocols, cancellation, failure redaction, microphone recording and WAV limits. CLI fixtures and intercepted transcription responses in these tests are separate from the live trials.

## Windows account qualification

See [QUALIFY.md](QUALIFY.md) for the version-by-version evidence from the Windows test on 22 December 2026. All three account paths succeeded there after personal Claude sign-in. The report combined two source revisions. Repeat the test using the packaged runner on each release candidate. Keep a passing connection distinct from an installed CLI, a signed-in account and a verified end-to-end graphic.

## Direction after the bracket review

Keep the individual fields available alongside quick actions. A graphic-specific match board exercises one graphic. The next operator study should use a full production with different graphics sharing data, such as a disc golf player profile, group scores, rankings, leaderboard, hole and ticker. Measure the steps and elapsed time to change graphics or stage a correction while another graphic is on air. Compare the rundown, a segment board and both together. Preserve operator approval before a change reaches Program.

Include a production-level connection for JSON files, an authenticated HTTP API or a workbook. Check field mapping, persistent identifiers, stale and missing values, manual broadcast overrides, reconnects and handoff to Studio. Keep credentials outside graphic packages. Current Creator spreadsheet import and handoff of mapped values do not implement this full feed workflow.

## Release limits and next checks

This build is for local evaluation. The packaged server and web client were exercised using Node.js on Linux and Chromium. The Windows runtime was verified against Node's published checksum. The new build still needs a native Windows run, including SmartScreen, CLI discovery, account calls, microphone hardware and persistent file prompts. Verify each supported personal plan before broader distribution.

Use a test production to evaluate hosted publishing, real Google access, a running Companion instance and Stream Deck feedback. No live service or hardware was paired in this run. Test long names, data refresh interruptions, logo placement and typography with the intended production kit. No universal text-fit guarantee is implied. The general show panel is local. Match controls also render in Studio on this branch. Studio receives its existing actions, pins, folders and bindings. General user-defined Studio layouts, Stream Deck match selections, custom macros, rehearsal observation, standalone shared tables, automatic feed polling, direct rundown insertion, account sync and managed credits remain future work.
