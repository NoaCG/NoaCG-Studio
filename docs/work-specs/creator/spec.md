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
clear way into Studio. The agent is the one the person already uses: Codex or Antigravity. (Claude was a third until 2026-12-30. A program
by somebody else may not run on a person's Claude plan, so what is said about it below is history.) It works with its own tools on real files.

## Owner requirements

- Creator is another way into NoaCG beside the plugin, the skill and the command line. There is one
  skill, one validator, one preview and one save route. A new ability is added to those first.
- All three agents are supported from the first release, as unmodified official programs that the
  person installed and signed in to. Creator never reads, stores or passes on a credential, and
  never moves a person to a paid service by itself.
- The agent has real freedom: its own tools, skills, planning and pictures. Templates are an optional
  start. Whatever the person's own agent program offers on the subscription may be used, its image model
  included. Creator switches nothing of it off. Only what NoaCG would pay for, or what needs a paid key,
  stays out.
- What Creator tells the agent stays short: the goal, the NoaCG format and the checks. No design rules.
- The agent edits freely inside the project folder and uses the NoaCG tools. It asks before anything
  else. Everything in the project's files can be undone,
  also after a restart. What was added to Studio is changed there.
- One switch beside the message: Ask permission or Auto. In Ask, the agent asks before its commands, except harmless
  ones that only read or print and those that its own sandbox holds. The answers are allow once and don't allow. In Auto, which is on from the start except for a folder from elsewhere, the agent's own auto mode
  reviews its steps and asks only when it needs to. Creator never falls back from Auto to a mode that
  approves everything: where an agent has no auto mode, it asks and the window says so. A folder that Creator did not make
  starts in Ask, and a choice made there counts for that project alone. Saving to Studio,
  signing in and operating a show are meant as the person's own click in both: Creator gives the agents no
  sign-in for them (owner's decision, 2026-12-24, in
  place of "Allow until done").
- A person pays for their agent with an account or with an API key of their own, and both ways count the same.
  When the computer has a key that the agent reads, Creator asks once which to use, before the first message.
  Both of Anthropic's ways to sign in are offered. Creator never changes to what is billed by use without a yes,
  also when the agent's program changed by itself, and the window says while messages are billed. It never shows a
  key. Codex takes no key from the computer's settings: a person signs in to its own program with one.
- Creator gives its own name and version to the agent, and nothing about the person, the computer or the project.
  The privacy text says so. The window says for every agent that it can be wrong.
- A project folder from somebody else starts nothing: its settings for an agent are left out, or the person
  is asked first.
- The window is simple: a chat and a canvas. Beside the message the person can choose how strong new
  work should be, in look and movement together: Normal, Extra or Over the top. The choice only guides
  the agent, Normal leaves it to the agent, and what the person writes counts more.
- Nothing goes on air from Creator. Studio owns productions, cues, playout and output.
- Add to Studio is one clear action with a summary first. It adds exactly what the summary showed, never
  duplicates by itself, and never updates a graphic in a published production. New graphics can be added to
  one. In the window, what goes to a rundown says Playout ("Add to Playout"), graphics alone go to "my
  graphics", and the account is NoaCG.
- Operator dashboards are a prototype and a test. The ordinary rundown stays as it is.
- No public claim about speed or quality before the trials show it.

Where every idea for Creator stands, with the reasons for what is left out, is in the
[feature list](features.md).

## Derived choices

- **New and small, on current `main`.** The branch `codex/noacg-creator` stays as a reference. Single
  parts may be brought over; the branch is never merged.
- **ACP for all three agents** (Agent Client Protocol: an app talks to an agent program over its
  standard input and output). Codex through its maintained adapter, Antigravity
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
  About 2 GB for each project is the target: the oldest steps go first, and the last one always stays. A project that is
  taken off the list keeps its history until it is deleted. The packages of a program (`node_modules`) are left out.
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
  checks the files and the validator itself. The agent's own statement never counts. A picture counts
  only when the agent received it, not when it was asked for or saved.
- A follow-up changes only one named label. The program compares every file before and after.
- After the agent program is closed and started again, the same conversation continues.
- Allow, refuse, no answer, cancel and a lost agent each end in a state the program names. Nothing
  outside the project changes without a yes.
- For each agent the receipt records versions, the mode used, which requests reached the program,
  time taken, and what was not protected.

### AC-2: The shared tools do what Creator needs, for every entry point

Complete on main.

Layer: CLI tests.

- The NoaCG tool server can be held inside one folder, links included, and started without `save`.
- Every requested action is pressed and pictured, or named as not tested.
- Several packages show side by side and on top of each other in layer order.
- An agent whose program saves the pictures of a tool as files is told to open them.
- The skill holds a recipe for testing what was asked, in at most two repair rounds, and one for a
  fresh reviewer who does not see the maker's reasoning.

### AC-3: A person makes, changes and reopens a small set of graphics in the window

Layer: Node tests and one new browser journey (a new user-visible flow), then an owner walk.

- Chat, canvas, Controls, selecting an element, a text and typeface edit by hand, undo and redo of
  the whole project across a restart, with large media and with files changed by someone else.
- The chosen style reaches the agent with the message and stays with the project.
- A narrow request changes nothing else. A permission question is shown as waiting, not as done.
- NoaCG calls inside the project go ahead without a question for all three agents, in the form each
  one reports them. The same calls on another place, another server, `save` and `pack` are asked.
- The window knows for all three agents whether a picture reached the agent, and in which order the
  agent looked and changed. It cannot know whether the agent saw a fault in it. An agent that never looked is not shown as having checked its work.
- The same brief given to Creator, the command line and the plugin gives the same kind of fields and
  actions, checked by the same validator version.
- The window always says in plain words what the agent may do without asking, that its commands run on
  this computer, and what a given agent does not enforce.
- Ask and Auto work with each agent's own modes. An agent without an auto mode asks, and the window says
  so. In both, the command line of an agent is not signed in to NoaCG and cannot sign in, so saving and
  operating a show are not among the things it is set up to do.
- Hooks, tool servers and other settings in a project's folder run nothing when an agent starts, tested with
  the real programs on Linux and Windows.
- An agent's own question to the person appears in the chat with its answers as buttons. Until now the
  session declines such questions.
- The agent choice also holds the agent's own models, with its default first. It has a way to sign in,
  through the official program, and a fresh conversation in the same project.
- A picture that the agent makes with its own image model goes into a graphic without a question about
  copying it. The program keeps such a picture in a folder of its own, outside the project, so the shared
  NoaCG tool puts it into the package. It takes files only from the project and that one folder.
- Making a picture is never counted as looking at the graphic.
- The agent is told that setup, sign-in to NoaCG and saving are not its task in Creator, so that it does
  not stop to ask about them. A question about the web says so in plain words.
- A message written while the agent works waits and goes out afterwards. The person can take it back. What waits when
  Stop is pressed, or when the agent fails, goes only when the person sends it.
- Several parts, also of different graphics, can be pointed at in one message.
- The color of a selected text can be changed by hand, beside the text, typeface and size.
- A project and a graphic can be renamed and removed by hand. Removing a graphic is a step of undo.
  Removing a project takes it off the list and leaves its folder.
- When the window is in the background, a system message says that the agent is done or waits for an
  answer. The computer does not go to sleep by itself while the agent works.
- A used-up plan limit is named as such. The project stays whole and another agent can go on.
- The keys that operators know from Studio play, step, update and clear the graphic in the window.

### AC-4: The agent checks what was asked before it says it is done

Layer: CLI and Node tests, then five new briefs for each agent, judged against a usability level the
owner agrees before the trial.

- Default, long, empty and multilingual values, every record and every requested action are tried.
- A known unreadable or misleading result stays marked as not ready.
- At most two repair rounds, then the better version stays. One failed graphic does not discard the
  others. Zero false "done".
- A short brief still gives a finished, restrained result.
- One brief needs a photo-like picture. Codex and Antigravity make it themselves. Claude Code has no image
  model and says so, or draws it as vector art or in code.
- Two briefs are fixed cases, because earlier agents failed them: a basketball board (a clock that runs
  down, +1, +2, +3, fouls, timeouts, undo) and a quiz (each answer revealed alone, the right answer,
  next question with the scores kept, full reset).
- The person can see what was tried: the pictures with long and empty text and the list of actions, in
  one place that is closed until opened.
- The time each brief took is reported, against the aim of a set that is ready to rehearse after ten
  minutes away.

### AC-5: A show can start from the person's own material

Layer: Node tests and the AC-3 journey, then an owner walk.

- Spreadsheets with a refresh, brand, logo, reference picture, template or whole kit, an optional
  interview, and projects from earlier test versions.
- One press on Transcribe turns speech into editable text in the message, with no paid service.
  It goes in at the cursor and is never sent by itself. Cancel, a refused microphone and a name with
  accents are tried.
- Files can be pasted or dropped anywhere on the chat, and each one shows in the message by name.
- An SVG made elsewhere (Illustrator, Figma, an image model) becomes a graphic whose named text layers
  are fields, through the importer NoaCG has, without a question and without redrawing it.
- An empty project offers the ways to start on the canvas: a template, a kit, own files, questions.
- A broken file is refused in words a producer understands. Two sources with the same name can be told
  apart.

### AC-6: Add to Studio puts a reviewed set in the right production, off air

Layer: the delivery and pack tests that exist, one journey in an existing browser file, then a check
of the wording with operators and newcomers.

- The last production, another one, a new one, or only the person's own graphics, with a summary of what is added, where, and that it is off air.
- A double press, a lost answer and a deliberate repeat behave as expected: update the one that is
  there, or add as new. A graphic in a published production is not updated, only added again.
- An update of several graphics can stop half way. The window then says what is done and what is left, and
  finishes it by doing it again.
- What is added is what the summary showed. When the project or the production changed since, nothing is
  added and a new summary is shown.
- Fields that an update takes away are named before it, and what was left out is named after it.
- Shared data, bindings, folders and pins arrive. Large media does not depend on the size of one
  request. Unused files are found and cleaned up without touching a used one.
- Export OGraf stays available. Export for SPX writes all graphics of one shape and an SPX project with the
  cues in their order, through `noacg pack --for spx`.
- A transition graphic can be saved as a stinger for OBS or CasparCG, through `noacg stinger`. The window shows the
  command's own setup steps and its own refusal, and never works out the cut itself.
  The graphics and their running order can be saved as a backup file from the menu.
- The person sets the order, folders and pins of the set in the summary, or asks the agent for them.
- The result says "Added. Nothing is on air until you press Take." and has "Open in Studio".
- The summary shows how much of the account's storage is used and what the set adds.

### AC-7: The beta decision rests on the exact build

Layer: an owner decision with receipts.

- A signed installer, tested on clean computers: install, update, uninstall, restart and undo.
- Twenty new briefs for each agent, all outcomes reported.
- A problem report that the person can read before sending, without sign-ins, private folders or the
  text of messages.

### AC-8: An operator can use a dashboard and return to the rundown without losing the show

Layer: the measurements of [show control](../show-control-surfaces/spec.md), then operator trials.
Runs beside the phases, after the countdown fault below is fixed, and holds back none of them. A
rollout is a separate decision.

- An agent proposes a dashboard and the person changes it by hand, or makes one without an agent.
- Rundown alone, both side by side, or the dashboard alone. Several dashboards, switched by hand.
- It points at cues by their id, also several cues of one graphic, and works in published productions.
  A missing target is grey and never replaced by another. A long label never moves a button.
- Creator's window gets no dashboard before the rollout is decided. There it tries graphics, and Studio
  runs the show.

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

Each phase adds here what the next one must allow for.

### Phase 1, the agent test (2026-12-23)

**AC-1 holds**, on the evidence in [the receipt](evidence/ac-1-real-agents.md): Claude Code and Codex 9
of 9, Antigravity 8 of 9 as recorded and 9 of 9 after a reading of its saved conversation. The owner
took the reading as the result and asked to go on. The fault was in the test's own count. The repaired
count is proven without an agent. In its first real runs, on 2026-12-24, the window still said
that Antigravity had not looked after its last change, although it had (see phase 3).

For phase 3:

- `creator/src/session.mjs`, `policy.mjs` and `pictures.mjs` are the parts to build on. They have no
  interface and know nothing about the test.
- **Each agent reports a NoaCG call in its own form.** Codex names server and tool, Claude Code has
  its own field, Antigravity sends a command `call_mcp_tool`. One function knows them, `noacgCall`.
- **Antigravity does not get pictures in a tool's result.** They become files outside that result,
  and its model has to open each one. After the label change it did not, and still said that it had
  looked. Opening them did not lead to a question in the real run.
- **The ACP library drops what it does not know** from a message, without an error. Read `call.raw`
  for anything that a person or a check relies on.
- Both adapters start in a mode that approves by itself. The session sets the asking mode first.
- In Codex a no ends the whole turn, so the window has to offer to go on.
- Codex made all its edits with shell commands and Claude Code about half of them, and each command
  is a question. That was five questions for Claude Code and four for Codex, for one graphic and one
  label. The questions showed whole scripts, which a producer cannot judge.
- Codex on Windows asks before every command, even to read, until its own protection is set up. The
  session turns on the light form when the person chose none.
- `noacg validate` rewrites the generated parts and `thumbnail.png`, so undo has to treat an agent's
  change and the renewal after it as one step.

### Phase 3, the window (2026-12-23)

The window is in `creator/app/`, everything it can do without a look in `creator/src/workbench.mjs`.
The owner chose the layout "chat and one large picture". AC-3 is **not** met yet: the walk with a
stand-in agent (`npm run test:window`) covers it except for the real agents and the owner's own try.

**The trial on Windows 10 (2026-12-24, commit e15765942)** had all three real agents. Each made a first
and a second graphic, and Stop and a new message worked with each. Undo and redo, a color, size and
typeface by hand, templates, a spreadsheet with a refresh, a logo and a drawing worked too. After "Don't
allow" no file was written outside the project by Codex and Claude Code. AC-3 still does not hold.
Against its criteria. Each point was changed on the same day and checked with a stand-in agent, not yet
with a real one or on Windows:

- Antigravity looked at its pictures after its last change, and the window said twice that it had not.
  The cause is not proven. Now an edit answers only for the files it names, nothing that changes while a
  NoaCG command runs counts, and a picture whose age cannot be told is called that. When the window
  still says "before", the saved conversation holds the order of the calls (`order`), to find out why.
- No system message was seen while the window was in the background. The likely cause is that Windows
  knew no Start menu entry for the program, so the packaged program now makes one.
- After "Don't allow" Antigravity ends without a word. The window now says that it stopped at the no,
  and offers to go on without it.
- A message sent right after Stop, during the check, waited until the person sent it once more. It now
  goes out by itself. What waited from earlier stays until the person sends it.
- Antigravity's own picture needed a question, see [the feature list](features.md).
- "Ask me questions first" gave a plain list with Claude Code, without buttons. The note to the agent now
  asks for its own question tool.
- What the window said about asking was not exact. Codex and Antigravity search the web without a
  question, and Claude Code runs some harmless commands without one. The window now says this for each.
- After a stop, the window called the agent's own late files "Changed outside Creator". It now waits
  until they are written.
- An agent also sees the connections that the person set up in its own program.

**A second trial on Windows 10 (2026-12-24, commit 78533f74)** repeated those points with the three real
agents. Fixed: Antigravity's stop at a no, a message right after Stop, questions as cards, and links.
Windows received the message that an agent was done; nobody has seen it on the screen yet. "Allow until
done" with Codex and closing the window while an agent works were right too. What was left has been
changed since then, and checked only with a stand-in agent:

- The window could not tell how old Antigravity's pictures were, and did not count its edits. The files
  were there, but not under the names that it gave. The form of those names was not recorded. Creator now
  understands the likely ones (addresses, a path after a slash, quotes), and `order` keeps the names.
- Antigravity let a helper make its picture, so the chat did not show it. A picture from outside the
  project is now shown when `noacg picture` puts it into a graphic.
- A new graphic was on the disk for five minutes before the window showed it, while Antigravity said
  nothing. The window now looks after every step of the agent, and says in a few words what it does.
- A press beside the text of the message went nowhere, and what was typed after it was lost.
- After the sign-in to NoaCG Studio the window showed what the command says, with the account's address and
  the start of its key. It was only on the screen, in no file and in no conversation. Nothing of that text
  leaves the part that runs the command any more. The address alone stands in "Add to Studio", see below.
- Tables in answers read as tables, an export says that the file is there, and a warning with words for
  programmers is folded away.

Add to Studio worked there with a real account: two graphics into a new production in the chosen order,
nothing twice when added again, and an update with a new color and a 4 MB picture. That was read from what
NoaCG stored. A package of two graphics opened in Studio on a development computer.

**A third trial on Windows 10 (2026-12-24, commit 1253d4ee3)** confirmed those changes with the three
real agents: Antigravity's "Looked at the result" and its own picture, the words while an agent works, a
table, a new conversation with another model, "Add again" and an export. Windows stored the message that
an agent was done in the same second. Changed since then, from that trial and from a review of the whole
window, and checked only with a stand-in agent:

- The list of agents says who is signed in. Claude Code and Codex are asked with their own status command,
  and only yes or no goes on. Antigravity counts as signed in after its first answer.
- Escape and a button lead from the first screen back to the graphic. A message and files that were not
  sent wait in their project.
- "Open in Studio" stays for the production that a project was added to last.
- "Both together" is a button of its own and no longer looks like one more graphic.
- Settings that Codex does not know are told once per project, as no fault.
- Stop ends an agent that does not listen after 15 seconds. "Add to Studio" finds a graphic in a folder
  inside another one. A refresh keeps a text changed by hand also when its row was gone for a while. A
  table that arrives after its project was left goes nowhere.

Not tried with real agents or a real computer: how the graphics look in Studio, the import of a package
there, Stop in the middle of making a graphic, whether the message that an agent is done is seen, an
agent's own sign-in to its end and Transcribe, a drawing or a spreadsheet with Codex and Antigravity,
dragging files in, whether an agent keeps a small change small while a style is on, several parts pointed at in one message, a used-up
plan limit, a clean computer and macOS. The owner's own walk is also still to come.

For the phases after it:

- The window frames the pages of the shared preview, the graphic and its generated control panel, and
  has no player of its own. It gives them only its colors, and tells a panel when a value changed in
  the files.
- Every change goes through `history.turn()`. The `noacg validate` after an edit by hand joins that
  edit's step a moment later (`amend`).
- An edit by hand writes the text at its one place, the page and the list of fields together. Typeface
  and size go into a marked block at the end of `css/template.css`. What has no single place is left
  to the agent, and the window says so.
- In "Both together" a click goes to the front graphic that shows something there, because each graphic
  is as large as the picture.

### Phase 5, the person's own material (2026-12-23)

In `creator/src/own.mjs` and the files it names, and `creator/app/material.mjs` with
`creator/app/ui/material.mjs` for the window. AC-5 is **not** met yet: the walk with a stand-in agent
covers it, and Claude Code made graphics from a logo, a spreadsheet and a drawing on Windows (2026-12-24).
Still to come: the other two agents, dictation on a real Windows and macOS, and the owner's walk.

- Material is ordinary files in the project's folder `material`. The agent hears with the message what
  each new file is for. An example picture may be looked at and never copied.
- A brand is a short text that the agent keeps in `material/brand.md` and follows in every graphic.
  One that came with a folder counts only after the person read it and pressed "Follow it".
- A file taken out of a message stays in the project. The window says so and offers to delete it.
- The list of projects has a page about privacy: what leaves the computer and what stays on it.
- A graphic follows one table through `material/data.json`, which an agent can write too. The table fills
  the values that the graphic starts with. It is no live connection: that stays Studio's work.
- Values that stand beside their names in a second table can be connected too, one by one (`beside`), such as the
  time of an update under the results. When a newer file takes the place of an older one, Creator names every value
  in the graphics that follow it which is still the older file's.
- A graphic that has no states cannot say whether it is on air. For it the last Play or Stop counts: it comes on
  again when its files change, and Stop, Update and Next are dimmed after Stop.
- A cue that only shows a graphic goes by the graphic's name when `rundown.json` gives it no `label`. Every other
  kind of cue needs one. "Add to Studio" names the cues that still say a text which was replaced in their graphic.
- A row that a person chose is matched by the name in it, and by its number only when two have that name or the
  name was corrected. A row that is gone or doubled changes nothing, and
  a text that a person changed by hand stays through a refresh.
- Templates, packs and earlier projects become graphics through the same bridge as `noacg scaffold`, so
  they need the internet. An earlier project stays where it is, and Creator makes a new one from it.
- Transcribe starts the computer's own dictation. The questions of "Ask me questions first" come as
  ordinary messages until the window can show an agent's questions with buttons.

### Quality, the first comparison (2026-12-25)

Five briefs (names for an interview, a basketball scoreboard, a quiz, a branded event, results from a
spreadsheet) went word for word to plain Claude Code, to Claude Code with the NoaCG tools, and to
Creator. A reader who did not know which was which compared the pictures, four times for each pair.

- Creator first won 6 of 20 readings against plain Claude Code and 3 of 20 against the tools. Its entrances
  began empty, its exits were weak and long names made heavy blocks.
- One more line in the first message asks the agent to judge new work as the show's art director would,
  also half way in and out, in every state and with very short and very long texts. With it Creator won
  14 of 20 and 11 of 20, and 18 of 20 against its own first round. An earlier round with that line won 14 of
  16 against one made at the same time without it. The jobs still take 4 to 9 minutes.
- It still loses the quiz to plain Claude Code, which fills the whole picture, and the results to the tools.
- All five first results loaded in CasparCG 2.4.0, took new text and went out clean. OBS is not tried yet:
  the way there is NoaCG Studio, which needs an account.
- The samples are small, and in these runs the agents could read this repository.
- Five second messages, such as a fifty-fifty button and team fouls, were done in 0.5 to 3 minutes. Each
  changed only what was asked for. The agent then told people to add a graphic again to a published
  production, where Creator changes nothing, so the first message now says how that goes.
- The same briefs with Codex and Antigravity on Windows: all ten were finished. In two of Antigravity's jobs
  the window said that it had not looked at some graphics, or not again. Its pictures all have one name and
  differ by their folders only, and Creator went by the name, so it took all of them for the graphic that was
  shot last. It now goes by the folders too. Checked with calls of the same form, not yet again on Windows.
  Creator does not send an agent back by itself to look again: no real job has been found that needed it.
- In those ten jobs Codex won 8 of 20 readings against plain Claude Code and Antigravity none, and 24 of
  Antigravity's 40 were fit for air, against all 40 of Codex. Measured on the 1920 by 1080 picture,
  Antigravity's names are 44 to 48 pixels and its other lines mostly 24 to 30, just above the 24 where the
  check warns. Codex takes 62 to 64 and 32 to 39, Claude Code 64 to 66 and 34 to 54. Antigravity alone now
  gets one more line in the first message, with sizes. A repeat with the same briefs decides
  whether it stays.
- Repeated on Windows with that line, three briefs once each: names 62 pixels, the quiz question 60, other
  lines 34 to 46, titles 88 to 96. The new ones won 11 of 12
  readings against the old ones and all 12 were fit for air, against 8, so the line stays. Against plain
  Claude Code Antigravity still won none. One job for each brief is a small sample.
- A look in a later message now counts for the last change, as long as nothing changed since. Before, the
  words "Did not look again" stayed when an agent stopped at a no and looked after "Go on without it".
- On air without an account: `noacg pack --out` makes a folder that serves the graphics to OBS or vMix on this
  computer. It played in OBS 32 on Linux. The button for it in the window was taken out again, because OBS
  gets the graphics from NoaCG Studio, and the first message no longer names it.

### After the owner's first try (2026-12-25)

- An agent goes on when its project is left. The list and the other projects show that it works, waits or is
  done, and a project that nobody looks at is let go when its last message is through.
- Above the picture stands whether it is finished. While the agent works the picture has a dashed frame, and
  only the end says "Done". The chat has a turning ring for as long as something works.
- A notice of an agent's program is never told as a fault. Claude Code said that its Remote Control could not
  start, and the window made "not signed in" of that.
- In Ask a graphic is often made without one question: the agent works in the project with the NoaCG tools,
  and Claude Code runs harmless commands by itself. Three jobs with it had 1, 2 and 5 questions, a small
  change none or 1. What ran without a question is now in the chat in Ask too, and the switch shows clearly
  which one is on.
- A lower third exported as OGraf shows the same at 1280 by 720, 1920 by 1080 and 3840 by 2160, when the
  player says its size. One that does not gets it at 1920 by 1080. NoaCG Studio's output fits any size. An
  upright picture shows it small in the middle, so that needs a layout of its own.
- Claude Code tells of its thinking in short when it is asked to (`--thinking-display`). It is shown as it
  comes. Codex does so by itself; not yet seen in the window.

The build of that day on Windows, tried by an agent: Codex and Claude Code went through the whole round. Both
worked on while the project was left, stopped in 0.6 seconds, and left no program behind. Antigravity was not
tried, because Creator showed "Installed" beside a "Sign in" button and that was read as signed out. Antigravity
does not tell how it is signed in. The list now says that the first message shows it. Changed after that round:

- What stands above the picture belongs to the last message that changed that very graphic. A message that was
  undone does not count, and the chat says "Undone" below it.
- What an agent's program says about itself, such as a plugin or a setting of the person's own or its link to a
  phone, goes to `notices.txt` beside the conversation. The chat shows a warning only when it is about the NoaCG
  tools, a hook that stopped the agent, a conversation that got too long, or the limit of the plan.
- The line beside the switch has one or two short sentences. What a command can do stands behind "More".
- A question that was skipped keeps its words and says "Skipped".

An older build was then tried with all three agents, and each round went through. New from it, changed the same day:

- After signing in to Antigravity nothing said that it had worked. Its program can be asked since version 1.5.28
  (`agy login --status`, which answers with its exit code). Creator now asks all three agents, at the start, after
  "Sign in" and when the person comes back to the window, and says in words whether the person is signed in.
- That Antigravity has no Auto on a computer was known only in the project where it had been tried. It now holds
  for every project, until the agent has another version. Before the very first message nobody knows it yet.
- A half made map showed "\n" between two words. Creator keeps the line breaks of a field as they are in the
  graphic's files, so this was most likely in what the agent had written so far. The file is gone with the undo.

Also new: a small message in the window when an agent in another project is done or waits, a sound for the same,
and a switch for each in Settings. Dictation will use Parakeet v3 on the person's own computer (the owner's
choice), late in the plan, because the first versions do not need it.

### Dependable (26 December, begun on the 25th)

Tried on purpose: a full disk, a lost network, Creator ended in the middle, an agent that ends, and many jobs in
a row in an order that a number decides (`test/many-jobs.mjs`, on Linux and Windows in each run). Changed by it:

- A full disk was told as "ENOSPC", and half a file could stay beside a graphic. It is told in plain words now,
  nothing is sent or changed on it, a waiting message stays, and what an agent had made gets its own step of undo
  when there is room again.
- After a power cut in the first message the agent did not know what it had been asked. Its conversation is now
  kept before it answers, and its words every few seconds. The chat says that the window was closed in the middle,
  the changed graphics are checked, and "Go on with it" takes the work up. Claude Code finished two graphics so.
- Claude Code tries again for more than two minutes when the network is gone, and then calls it a server error, which
  the chat told as "too busy". It is told as a lost connection now. Meanwhile the line above the message says
  that it waits for the internet connection, or that nothing was heard for some minutes. Below that it says for how
  long the agent works, without the time in which it waited for an answer, and which graphic changed last. Creator looks
  at the files every five seconds for this, because Antigravity can write for minutes without a word. A file that
  changed counts as a sign of life.
- A Stop pressed in the instant after sending, before the agent had the message, was lost. Found after about
  2,400 jobs.
- A message sent in the instant before its project or the window was closed could start an agent after everything
  else had ended, and nothing ended that one. Such a message is kept now and waits in the project.
- Creator ended by force, as by the Task Manager: the agents and what they had started end too (`test/cut.mjs`, with
  the real programs). Known: on Windows a command that Claude Code runs at that moment goes on until it is done.
  Creator does not look for it at the next start, because it could end a program of the person by mistake.
- An agent can ask in plain words and end its turn, as Codex did on Windows when a map had no region. The window said
  "Done". An answer whose last paragraph asks something, after which nothing was changed, now says that the agent
  waits for an answer: in the chat, above the picture, in the list and as a message. With a change it says "Done"
  and that there is a question. The agents are asked to choose small things themselves and to say what they chose.

### Better graphics (27 December, begun on the 25th)

- **Three versions.** A button beside the message asks for three versions of what the message describes. With no
  words it is about the graphic on the picture. The person's own agent makes them as three ordinary graphics in
  folders named `<name>-version-1` to `-3`, so nothing else is kept, and an agent that is asked in plain words
  makes them in the same way. They stand together in the row of graphics and stay ordinary graphics: each gets a title
  of its own, so that a cue and a production mean one of them, and all can be exported. "Keep only this version", behind
  the name of a graphic, keeps one under the shared name and removes the others, after a question and as one step of undo.
  It also ends the notes about versions of that set that were not made.
- **What was not made.** A version or a new graphic that a message asked for and did not bring has its place in the row
  and a card beside the picture, with the reason and "Try again", which makes only that. The reason is the fault that
  happened or the agent's own first sentence, never a guess. After Stop nothing is offered: the person ended it
  themselves, and the message is still in the chat. An open question and a fault that ended a message stand
  in the same place, because people do not read the chat while they wait.
- **The look of a new graphic.** The person chooses "New look" or "Like" one of the graphics, for one message. Before
  that every new graphic followed the first good one, so a weak first one spoiled all later ones. The graphics of one
  running order still follow each other.
- **Upright video.** The list at the name of a graphic makes one for upright video, 1080 by 1920, as a second
  graphic with a layout of its own. Graphics of different shapes are not laid on top of each other.
- **A production for each shape.** The picture of a production is as large as its largest graphic in each
  direction, so an upright graphic would turn the output of a wide show into a square of 1920 by 1920. Add to Studio
  therefore sends the shape that is on the picture, without the cues, folders and pins of the other one, and a
  project remembers a production for each.
- Tried with the real Claude Code: a lower third in three versions took under six minutes, and the three were different
  ideas. A change after the choice went to the kept one, and the upright one was laid out anew in a minute and a
  half. Found by it: the chat could say "Did not look again after its last change" when a NoaCG check had only
  renewed the files while it took its pictures. Repaired.

### More kinds of graphics (28 December, begun on the 25th)

- **Ten kinds, tried with the real Claude Code** through Creator's own workbench: a football line-up, a league table,
  election results, the results of a round, two players against each other, the programme of an evening, a weather
  forecast, an object with a photo, a product test and a series of photos. Each came from a few sentences without
  design words, in three to seven minutes. Each was played, changed on air, filled with very long texts and stopped,
  and read twice without knowing who made it: all ten fit for air both times. Four made once more were too.
- **Typefaces without a question.** Seven of the ten looked for the `noacg fonts` command, did not have it, and most
  then downloaded a typeface by hand, which is a question to the person in Ask permission. The NoaCG tool has it now,
  and it runs without a question, because it takes open typefaces from Google Fonts only, with their licence, and
  writes only into the graphic. Any other download is still a question.
- **The model has a name.** An agent's "Default" stands in the list under the name of the model behind it, with what
  the agent says about it, and the button under the message shows the model in use. When an agent does not tell what
  is behind its default, its own word stays. A new project begins with the model that the agent recommends, also when
  the agent's own conversations begin with another one, and with that one when the agent recommends none. From the
  first message on the project stays with it until the person chooses another.
- **"New chat" (30 December).** It stands above the chat and on the empty canvas, and renews every agent of the project at
  once. It can be pressed when no work goes on and no message is on its way.
  - A message that was cut off by a closed window, a fault or a lost connection, or that never reached the agent, becomes a
    waiting message first, with its files and with what the person answered meanwhile. It goes only when the person sends
    it, and tells the agent that it was asked before. A message that was stopped, finished or undone does not come back.
  - The project is written before the chat, in one step, with a mark. When Creator ends in between, the next opening
    finishes the new chat, and nothing is doubled. When the project cannot be written, nothing has changed.
  - The earlier text stays in the same file. "Earlier chats" shows it.
  - The plus button starts no new chat. It makes another graphic in this one.
- **One look for a show (30 December).** With a message from the empty canvas, and with the first message of an agent that
  has no conversation here, goes a note that names the project's graphics and one of them to look at: the first that went to
  Studio, else the first whose check passed. It stays the same one. The message, the brand file, the house rules and the
  chosen look come first. A graphic made elsewhere, an untouched start and an undecided version are never that one.
- **The reasoning level (30 December).** The button under the message shows the model and how long it thinks, and its menu
  holds the levels that the agent offers for that model. A choice is kept for the project and model, and new projects begin
  with it. Without a choice the level that the person set for the agent stays. Who set none begins every new conversation
  with Codex, and with Opus or Sonnet in Claude, at Medium, which the menu calls "suggested for graphics"; a conversation
  that runs keeps its level. After Creator changed the model itself it sends the level in the agent's settings file, else
  Medium for these and the model's default for others. Where that file cannot be read or names a profile it sends none. It
  writes no settings of an agent. "Ultra" and "Persistent" are offered only to a person who has them set already. Each
  finished message keeps its model and level, and the log has them.
- **"Ask" is "Ask permission".** It was taken for questions about the design. Those come in both, when the person asks
  for them in words or with "Ask me questions first".
- **No bare templates.** A new graphic comes on the picture when it is done: when the agent's work ends, or, of several
  in one message, when the agent has looked at it and goes on with another. Until then it has a place of its own in
  the row, with the drawing, and so has every message for a new graphic that waits. The person can go from one to the
  other, and what they chose stays on the picture until all of it is done.
- **Less thinking at a time.** One or two whole sentences, each long enough to read. All of it still opens afterwards.
- **A spreadsheet for many values.** The agent offers one, makes it with the values that are there, connects it, and
  says what goes where. "Open" beside the table makes an Excel file of the person's own from it, in "Spreadsheets"
  beside the projects, and "Refresh" reads that file again. The agent then leaves the table alone.
- Known: without a sheet, a graphic with many values has a control panel of many equal boxes. A playoff bracket had 32. A
  table made from those boxes, and a button that empties them, are being built in the shared control panel.

### The second round on Windows (25 December, build 485f4a8ac)

All three agents went through every point. Stop took 0.6 seconds with each, also with Codex in the middle of its work.
Three versions and upright video worked. The repairs after it:

- A graphic that is gone after Undo keeps its name in the chat, which says "Undone: Finland Weather" and no longer
  "Changed" above it.
- Claude Code tried to open its session to the phone (Remote Control), because the person's own settings ask for it in
  every session. It is off for the sessions of this window: questions would be answered where the window does not see it.
- An agent that ends with only a question was tried with Claude Code: the window says that it waits for an answer.
- "Refresh" kept old scores when the agent had filled the list in its own way, with names in capitals or a dash for an
  empty cell: Creator took every difference for a change by hand. Now it writes down what a person really wrote into a
  connected graphic (`hand` in `material/data.json`), and only that stays.
- **Export** is the one button for everything that leaves Creator. It opens a panel with the places at the side: NoaCG
  Playout, then the other playout programs (SPX, CasparCG, OGraf), then files (a picture, a stinger for a transition, the
  backup file). A place that has nothing to take is not there, only NoaCG Playout stays and says why a graphic made
  elsewhere cannot go. The panel opens where something went last, in every project, unless that was one picture or movie.
  An adding that has no answer yet and a stinger with news come before that. Studio is asked about the account only when
  its place is open.
- **Which graphics** go is one choice, shown in the row above the picture and at the top of Export: all, only the one on
  the picture, or some. A tick chooses, and so does a click with Ctrl or ⌘. A chosen picture has a blue border and a filled
  tick. The amber line means only that it is on the picture. "Show together" puts the chosen ones on the picture at once.
- Several graphics for CasparCG or OGraf are one ZIP with a folder for each. Each one gets the whole check first. One
  with a fault is repaired, left out, or goes all the same, as the person says. SPX and Playout take none with a fault.
- **Backup file**: the graphics, their cues, folders and pins, in the format that NoaCG Playout opens. Creator opens it
  too, and puts its running order behind the one of the project. A name that is taken gets a number. The panel and the
  import name what is not in it, such as shared data and equipment cues.
- **Picture (PNG)**, under "Export": the graphic as it stands on the picture, with the values that
  were typed and the buttons that were pressed since the last Play, in its full size and with a transparent background. It
  is a backup without NoaCG, and something to show for an approval. It is `noacg screenshot --background transparent`, so
  an agent can save the same picture when it is asked.
- `window-agents.mjs ... short` tries the newest parts and Stop in about 20 minutes. The whole round stays for before a
  release.

### Before the first release (night to 26 December)

- **One spreadsheet for all values of a graphic.** Two rounds in which an agent made and filled the table ended in two
  different shapes. Now the window makes it. A graphic with seven values or more, or with a list, has "Fill in a
  spreadsheet" under its picture: an Excel file with one row for each player, team or place, in the same shape that NoaCG
  Studio's control page writes, so the same file works there with "Connect data". Save it, press "Refresh". A brought file
  or Google Sheet in that shape finds its graphic by itself. The agent only names the fields so that they make good rows.
- **The first screen** is the page to sign in on when nobody is signed in to an agent: the three agents, what each one
  needs, and a button to sign in to it or to get it. It goes away by itself after a sign-in. "Continue without an agent"
  leads to the projects, because templates and earlier projects open without one, and "Sign in to an agent" leads back.
  Nobody who is signed in is kept out: an agent that does not say it, a key that was found, or an answer that takes more
  than five seconds lead to the projects when there are some. A sign-in that ends later changes nothing on the screen;
  the next message says it, as before. The projects start with a "New project" button, which then asks for the name.
- **A strange folder.** Git's settings in a folder can name programs, and "git status" starts some of them. Claude Code runs
  it without a question. The person is asked before an agent starts in such a folder. The settings of an ordinary clone
  are known, and anything else counts, so a new kind of setting is asked about too. Every folder
  of the project is looked at.
- **A large folder.** Undo keeps a copy of everything, so a folder over 1 GB or 20,000 files is refused before a copy is made.
- **A graphic that hangs.** All previews shared one process, so one endless loop stopped every picture until a restart. Each
  has its own process now. One that does not answer four times in a row is ended, stands as "Cannot be shown", and is back
  when its files change.
- **No internet.** The check needs noacg.studio, and Google Chrome or Microsoft Edge. Without it the window said that a fault was found. Now it says that the
  graphic is not checked yet, and tries again every minute.
- **The library.** The words said that saving is always the person's own click. The NoaCG tool that an agent gets here is not
  signed in, but in Auto an agent can start another copy of it. The words say only what is true now.
- **A layout that falls apart when a graphic is shown again.** The graphics' own runtime clears every "style" attribute
  inside a graphic when it is put back on air after a reload. An agent had placed a whole bracket with them, and the check
  found nothing. Since #4457 the runtime keeps them. The agents are still told to use the stylesheet.
- **A spreadsheet and its graphic.** It goes to the graphic that it was made for, and says so when two are alike. What a
  person writes by hand stays until the spreadsheet says something new there. Undo takes the two away together.
- **An Excel file with several sheets.** Each sheet that a person sees is a table of its own, named after the file and the
  sheet. Adding or refreshing the file reads all of them at once and is one step of Undo. A sheet that has gone is named, and
  what it had stays. A table from before this keeps to the first sheet, as it did.
- **Fields as a table.** The control panel that NoaCG Studio writes shows rows of fields as a table with "Clear all" and
  "Undo clear". In Creator it has the whole width, and Play, Stop and Update stay in sight below it.
- **Installing.** One Setup file for Windows, without administrator rights and without a signature, so Windows warns about it.
  Codex and Antigravity need nothing more. The start tells when there is a newer version.
- **The same test on Windows, 26 December.** An agent asked a second question instead of making the bracket: it now asks
  in one message and makes the graphic after the answer. Numbers typed into the Excel file got warning marks: the cells of
  number fields are numbers now, and a score is such a field. What was stopped before it had a graphic is named by the
  person's own words after Undo, and the agent hears that its work was taken back. An agent without Auto shows "Ask
  permission" as chosen. "Sign in" waits until the agent's program has told whether the person is signed in.

### After the first release candidates (from 26 December)

- **A person's first minutes.** An empty project shows three examples; a click writes one into the message and sends
  nothing. The wait for the first graphic says that it can take a few minutes. "Add to Studio" says before the sign-in what
  NoaCG Studio is for, and after a new production how it gets into OBS. The agents' rows say where a free account is enough.
- **Tune.** Beside "Controls" below the picture: position, how it comes in and goes out, speed, colors and sizes, with
  Play and Stop beside them and five backgrounds. The rows are the live preview's own. The picture follows while a slider
  moves and does not load again. Each change is one step of Undo, in words. Another animation is played at once. While an
  agent works the rows are locked, because it writes the same files.
- **Tune in order, with a way back (31 December).** How a graphic comes and goes stands first, then at most four colors,
  then position and size. The rest is behind "More colors" and "More settings". Colors that were made nearly the same
  (`app/ui/alike.mjs`) are one choice: they change together and keep what sets them apart. Greys, whites and blacks never
  are, and words never go with a ground. "More colors" has each one alone, with its opacity.
  A double click on a slider, or the arrow beside a value, takes it back to how it was made, and "Reset all" takes back
  everything on the page. Each is one step of Undo. "As it was made" is the value before the first change in Tune. A value
  that the agent or another program writes later is how the graphic is made from then on, and what they leave alone keeps
  its way back. Undo, redo and a restart know the one of their own moment, because each step of undo keeps it. For values
  that were set before this version there is only Undo. A color goes back in every graphic that has the same one while
  "In all graphics" is ticked, each to its own. A double click on the slider for how solid a color is takes
  back only that.
- **Duplicating.** "Duplicate" in the menu of a graphic (a right click on its small picture, or its name at the top) makes a
  second one in one step of Undo, without an agent. It has the files as they are now and the words that stand in the fields,
  the same live values, and the next free name ("Strap 2"). Its one cue says what the first cue of the original says, and
  stands after the original's, in the same folder. A folder that goes up with one Take stays as it is, and the cue comes
  after it. On air the copy does what the original does, and the others stay as they are:
  what the running order says of the original it says of the copy, where a template set lets the original take turns the
  copy has the same number in the set, and otherwise the next free one on its side. A spreadsheet stays with the original.
  A graphic that was made elsewhere, and one that is a whole project, have no such button.
- **Order.** A small picture is dragged to another place in the row, or goes one place along with Alt and an arrow key. The
  other pictures make room while it moves, and Esc puts it back. It is one step of Undo, without an agent, and not while one
  works. Versions of one design move together. The order is that of the cues in `rundown.json`, which is made when there is
  none, so exports and "Add to Playout" follow it. Of several cues of the graphic the ones go along that would hold it back.
  A folder that goes up with one Take stays whole and moves as one. Out of another folder a cue can be taken, and one that is
  put between two cues of it joins it. A rundown that is in Playout already keeps its own order.
- **What the agent does.** The line above the message names the graphic that a step is about, when the step tells it:
  "changing “Strap”", "checking “Strap”", and "checking how “Strap” looks" for a picture that the agent made of it. A
  picture that the person brought is "your picture “Logo.png”". When nobody can tell which of its graphics it is, it says
  "checking how its work looks". Of any other picture it says only that the agent looks at
  one. Below stands for how long the agent is at the message, and the newest change.
- **A click outside closes.** A question, a list or a page in front of the window closes by a click outside it, as by
  Escape, and that answers nothing: only the button with the deed on it does it. Two stay until they are closed on
  purpose, because something typed or chosen would be lost: the API key, and a template from the first choice on. What an
  agent asks stands in the window itself and waits for an answer.
- **The row by keyboard.** The small pictures are one place for Tab, however many there are: the picture, its box to tick, its
  bin, and then the plus. The arrow keys, Home and End go along the row, and what they come to is wholly in view.
- **The tabs under the picture stay where they are** while the mouse is on them: the controls of a graphic that was just
  chosen get their own height when it leaves them, and at the latest after one and a half seconds. A graphic that was
  chosen before gets it at once.
- **The typeface in Tune.** Above "Text size" stands the typeface of the whole graphic, from the same list as in the bar
  over a clicked text. It is the one that the graphic names at the top of its stylesheet (`--font-heading`). One of its own
  for labels or numbers is behind "More settings". A text whose typeface was chosen in the bar keeps it. It goes for this
  graphic only, is one step of Undo and has the same way back as the other values.
- **"Done" means that the check passed.** The line above the picture speaks of the files as they are now: "Done", "Needs
  attention" when the check found a problem, "Still to check" after an edit by hand, and "Not checked yet" with the reason
  when the check could not run: no internet, no Chrome or Edge, or too slow. The result is kept with the files, so undo and
  a restart bring back the right one.
  A project without any message says "Checked, no problem found" when the check passed.
- **Whether an agent looked at its work** is known only from what its program reports. Codex opens pictures with a tool of
  its own and names only the file, and it puts its commands inside a shell. Both count now. When nothing was reported, the
  chat says "No sign that it looked at the result", and no longer that it did not look.
- **Add to Studio** names the graphics whose picture shows words that were only typed below it, because the files go
  along and those words do not. Creator has a sign-in to NoaCG Studio of its own. It keeps what Studio calls each graphic,
  to find it again later.
- **Words typed below a picture stay with the project (29 December).** They were gone when the project was opened again,
  without a word. Now they come back in the same boxes and on the picture. They are kept beside the project, not in its
  files, so nothing is checked, undone or loaded again because of them, and the files stay what the agent made. The rules:
  - What counts is a value that a person typed or chose in a box, and the rows of a list. A score that a button made, a
    running clock and a loaded entry do not count. Of a field that was typed in, whatever was sent later counts too: 5
    typed and 2 pressed is 7. A clock comes back with the time that it was set to. "Clear all" of a table counts once it
    is sent.
  - Each letter is kept at once, so also the words of a box that was not left when the project or Creator closes.
  - A field whose value in the files changed meanwhile, by an agent, an undo or a spreadsheet, shows what the files say.
  - "Add to Studio" takes them along as before, also when their picture was not on the screen since the project was opened,
    and still names the graphics where they do not go along.
  - The words of versions go with the version that is chosen, and come back with the undo of that choice, as long as the
    project stays open.
  - A full disk is said, and the words are written with the next ones, or when the project or Creator closes.
  - Known limits: Undo does not take back what was typed, an agent does not see it, and words typed for a graphic that was
    made elsewhere stay only until Creator closes. Where an agent renames the folder of a graphic or a field, the words of
    it are gone. A graphic that was removed and made again under the same name gets its words back.
- **Getting an agent (29 December).** "Install" opens the steps for this computer: where to paste, the line that the
  makers publish for their own program, with "Copy", and what comes after it. Creator runs nothing itself. It also looks in
  the folders where those installers put their programs, and "Look again" asks the computer for its folders afresh,
  because a program that is open already does not hear of a new PATH. The rows of Codex and Antigravity ask for the
  program for the terminal: their desktop apps do not bring it. Antigravity signs in with "agy login", which opens the
  browser itself and takes work accounts too; a version before 1.5.28 gets the older way with a code. Without Google Chrome and Microsoft Edge the first screen says that one of them is needed. In a project without
  an agent the chat has one sentence and one button.
- **The way to OBS (29 December).** "Open in Studio" opens the rundown with the playout panel and its OBS steps open, where
  "Publish" and the link are (`#/production/<id>/obs`). Its button stands right below "Added". It publishes nothing. A reload shows the page as ever.
- **Before something goes to Studio (29 December).**
  - "Not finished" stands above the button for a graphic whose agent was stopped or ended early, in the words of the
    canvas. It can be added all the same. What counts is the newest message that changed the graphic and was not undone.
    A version that is chosen keeps the mark of the message that made it.
  - An update names a field that got another title or another kind while cues in Studio hold a value for it: "Home" is
    now "Away". A cue finds its value by the field's id alone, so it would show under the new meaning. Nothing is stopped
    and no value is changed. It is said once more after "Added". Two kinds of text are the same kind, and a field that
    became a button counts as one that is gone. Where the cues cannot be known, as in another rundown with the same
    graphic, it is said too.
  - The account that is signed in to NoaCG Studio is named, with "Change account" and "Sign out". The address goes from
    the command to that list and into no file, log or conversation. The account of now stays until another one has signed
    in. Both wait while an adding has no answer, because only the same sign-in can find it again. The rundown that was
    used last is offered only to the account that it belongs to, where that is known.
- **The cues of a graphic (29 December).** A graphic with several cues in `rundown.json` has them in one line under its
  picture. A press plays that cue: the values in the graphic's files, those of the cue over them, and the shared ones of
  `data` and `bindings` over both, as a new production does. Nothing is written. The boxes below keep what is in them
  and are pale meanwhile, and only they go to Studio as typed words. Play, Update, Stop, a new word in a box, or the same
  cue pressed once more ends it, and so does a new load of the graphic. A PNG and a stinger have the words that are on
  the picture. Not yet: changing the words of a cue there, cues of graphics that were made elsewhere, and the values
  that a spreadsheet of the show gives a cue in Studio. A graphic with one cue has no line.
- **A table without a column for a text (29 December).** When a person connects a table to a graphic, a line names the
  texts that it has no column for, once: the sample text of a design would stand on air beside the words of the table.
  Nothing is guessed. Not named are empty fields, colors and pictures, and what the person typed below the picture.
- **A plain set to start from (28 December).** Agents still design freely and never build from templates. For a person who
  only needs names and a title there is Basics: eight graphics that lie in Creator itself and need no internet. The very
  first start opens them as a finished show, which is an ordinary project. A color or a typeface is chosen for the whole
  set before it is added, and Tune changes a color in every graphic that has the same one, as one step of Undo.
- **What must land first:** #4528 (on main), #4034 and #4043.
