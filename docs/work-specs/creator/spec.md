# NoaCG Creator: a small desktop window for making graphics with your own coding agent

Status: agreed by the owner on 2026-12-23 (`work.json`). Phases 1 and 2 may be built, on branches.
Every landing of Creator work needs its own yes from the owner, so auto-merge stays off on its pull
requests. Serves the agent scenario of the North Star (`docs/GOALS.md`): need, agent, package, on air.

## Problem

A person can already ask a coding agent for a broadcast graphic, watch it in `noacg preview` and
save it to Studio. They need a terminal or an agent app, a plugin and some knowledge of both. There
is no one place where a producer describes a whole show, sees all its graphics together, points at
what should change, undoes a bad turn and hands the result to a production.

## Goal

A desktop window with a chat, a canvas, the graphic's own controls, simple hand edits, undo and one
clear way into Studio. The agent is the one the person already uses: Claude Code, Codex or
Antigravity. It works with its own tools on real files.

## Owner requirements

- Creator is another way into NoaCG beside the plugin, the skill and the command line. There is one
  skill, one validator, one preview and one save route. A new ability is added to those first.
- All three agents are supported from the first release, as unmodified official programs that the
  person installed and signed in to. Creator never reads, stores or passes on a credential, and
  never moves a person to a paid service by itself.
- The agent has real freedom: its own tools, planning and pictures. Templates are an optional start.
- The agent edits freely inside the project folder and uses the NoaCG tools. It asks before anything
  else. The whole project can always be undone, also after a restart.
- Nothing goes on air from Creator. Studio owns productions, cues, playout and output.
- Add to Studio is one clear action with a summary first. It never duplicates and never changes what
  is on air or next.
- Operator dashboards are a prototype and a test. The ordinary rundown stays as it is.
- No public claim about speed or quality before the trials show it.

## Derived choices

- **New and small, on current `main`.** The branch `codex/noacg-creator` stays as a reference. Single
  parts may be brought over; the branch is never merged.
- **ACP for all three agents** (Agent Client Protocol: an app talks to an agent program over its
  standard input and output). Claude Code and Codex through their maintained adapters, Antigravity
  through its own support. The open source app [Gui](https://github.com/brijr/gui) (Apache-2.0)
  connects the same way. Code taken from it keeps its notice. Gui is not forked: most of it serves
  websites and phone apps.
- **Ask, never automatic approval.** Gui approves every request by default. Creator uses each agent's
  asking mode and answers project edits and NoaCG tools itself.
- **The NoaCG tool server gets its own fence**, because tool servers run outside every agent's
  protection.
- **Hand edits live in Creator's window.** The preview page stays play, tune and point
  ([graphic creator in Claude Code](../graphic-creator-in-claude-code/spec.md), non-goals).
- **Creator keeps its own copies for undo**: every file, whatever its size, outside the project.
- **Dashboards arrange existing cues, folders and pins**
  ([show control](../show-control-surfaces/spec.md)). No board system beside them.

## Non-goals

- A second playout engine, validator, preview, template format or save route.
- Forking or patching an agent program, or a sign-in of Creator's own.
- Selling model use.
- The tournament and match boards of the reference branch.

## Acceptance

One criterion is one phase. Phase 3 starts only after AC-1 holds for all three agents, or after the
owner has decided what to do about one that cannot.

### AC-1: All three real agents make and change a graphic in a lasting session

A test program without a real interface, in `creator/`. Layer: Node tests with stand-in agents, then
a run with real agents on an owner Windows computer, and a setup check on a clean one.

- From one sentence in an empty project, each agent makes a graphic as files, looks at a picture of
  it, corrects something it saw, and ends with a package that passes `noacg validate`. The program
  checks the files and the validator itself. The agent's own statement never counts.
- A follow-up changes only one named label. The program compares every file before and after.
- After the agent program is closed and started again, the same conversation continues.
- Allow, refuse, no answer, cancel and a lost agent each end in a state the program names. Nothing
  outside the project changes without a yes.
- For each agent the receipt records versions, the mode used, which requests reached the program,
  time taken, and what was not protected.

### AC-2: The shared tools do what Creator needs, for every entry point

Layer: CLI tests.

- The NoaCG tool server can be held inside one folder, links included, and started without `save`.
- Every requested action is pressed and pictured, or named as not tested.
- Several packages show side by side and on top of each other in layer order.
- The skill holds a recipe for testing what was asked, in at most two repair rounds, and one for a
  fresh reviewer who does not see the maker's reasoning.

### AC-3: A person makes, changes and reopens a small set of graphics in the window

Layer: Node tests and one new browser journey (a new user-visible flow), then an owner walk.

- Chat, canvas, Controls, selecting an element, a text and typeface edit by hand, undo and redo of
  the whole project across a restart, with large media and with files changed by someone else.
- A narrow request changes nothing else. A permission question is shown as waiting, not as done.
- The same brief given to Creator, the command line and the plugin gives the same kind of fields and
  actions, checked by the same validator version.

### AC-4: The agent checks what was asked before it says it is done

Layer: CLI and Node tests, then five new briefs for each agent, judged against a usability level the
owner agrees before the trial.

- Default, long, empty and multilingual values, every record and every requested action are tried.
- A known unreadable or misleading result stays marked as not ready.
- At most two repair rounds, then the better version stays. One failed graphic does not discard the
  others. Zero false "done".

### AC-5: A show can start from the person's own material

Layer: Node tests and the AC-3 journey, then an owner walk.

- Spreadsheets with a refresh, brand, logo, reference picture, template or whole kit, an optional
  interview, and projects from earlier test versions.
- One press on Transcribe turns speech into editable text in the message, with no paid service.

### AC-6: Add to Studio puts a reviewed set in the right production, off air

Layer: the delivery and pack tests that exist, one journey in an existing browser file, then a check
of the wording with operators and newcomers.

- New or existing production by name, with a summary of what is added, where, and that it is off air.
- A double press, a lost answer and a deliberate repeat behave as expected: update the one that is
  there, or add as new. What is on air and what is next stay as they were.
- Shared data, bindings, folders and pins arrive. Large media does not depend on the size of one
  request. Unused files are found and cleaned up without touching a used one.
- Export OGraf stays available.

### AC-7: The beta decision rests on the exact build

Layer: an owner decision with receipts.

- A signed installer, tested on clean computers: install, update, uninstall, restart and undo.
- Twenty new briefs for each agent, all outcomes reported.

### AC-8: An operator can use a dashboard and return to the rundown without losing the show

Layer: the measurements of [show control](../show-control-surfaces/spec.md), then operator trials.
Runs beside the phases, after the countdown fault below is fixed, and holds back none of them. A
rollout is a separate decision.

## Related work outside this spec

The countdown fault in `src/templates/shared/stageFit.ts` (a line that is not laid out when the fonts
are ready keeps the height of one row) is fixed by itself, as a fault in today's Studio.

## Risks

- An agent works well in its own app and badly through the connection. AC-1 comes first for this.
- Setup for a person without technical skills: the agent program, its sign-in and a browser for the
  checks. AC-1 includes a clean computer.
- Claude Code's shell protection does not run directly on Windows. An approved command can do what
  the person's account can. Creator asks each time and says so.
- The adapters change quickly. Versions are pinned and changed on purpose.

## Phase notes

(Each phase adds here what the next one must allow for.)
