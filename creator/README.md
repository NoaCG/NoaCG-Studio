# NoaCG Creator

A desktop window for making broadcast graphics with your own Codex, Antigravity, Grok or OpenCode, or with Claude and your
own API key. What it is for and what it must do: [the spec](../docs/work-specs/creator/spec.md). What changed:
[CHANGELOG.md](CHANGELOG.md).

```sh
npm ci --omit=optional   # without the copies of the agents that the adapters bring
npm run window           # opens it
npm test                 # against a stand-in agent, no account and no browser
npm run test:window      # the whole window with a stand-in agent
npm run test:whole       # whole shows into NoaCG Studio, the package and SPX, compared and played cue by cue
npm run test:stranger    # what a folder from somebody else may start, with the real programs
npm run test:programs    # the real Codex program with a pretend model, no account
```

## The window

It runs on Electron: the chat on the left, the graphic on a large picture, its fields
below. `app/start.mjs` is the program, `app/ui/` the page. The page has no access to files or programs:
it draws what the program sends and asks for the few actions that `start.mjs` lists.

The graphic and its fields are the pages of `noacg preview`, each graphic on an address of its own. The
fields are the control panel that NoaCG generated, in the window's colors, so what works there is what
an operator gets. `npm run test:window` walks through all of it with a stand-in agent and the real NoaCG
tools (on Linux without a screen: `xvfb-run npm run test:window`).

`node scripts/package-window.mjs <folder>` makes a folder for Windows with the window and everything it
needs except the agents. Run `node scripts/build-shared.mjs` before it. `scripts/package-installer.mjs` makes the installer from it, and
`.github/workflows/release-creator.yml` tries that on Windows and publishes it when it is started by hand.

| File | What it does |
| --- | --- |
| `src/projects.mjs` | The projects on disk: ordinary folders with graphics. What Creator remembers is kept elsewhere |
| `src/history.mjs` | Undo and redo of a whole project, large media included, also after a restart |
| `src/conversation.mjs` | What the window shows of a conversation: messages, what the agent did, checks and open questions |
| `src/explain.mjs` | A permission question in plain words |
| `src/workbench.mjs` | All of the above for the window: what it shows, and each thing a person can do |
| `src/style.mjs` | How far the look and movement of a new graphic may go, chosen beside the message |
| `src/house.mjs` | The house rules of a project: what counts for everything in it, whoever the agent is |
| `src/versions.mjs` | Several versions of one design: how an agent makes them, and which graphics belong together |
| `src/form.mjs` | An agent's own question to the person, and the answer in its form |
| `src/trouble.mjs` | What went wrong with an agent, in plain words |
| `src/connect.mjs` | Finds a person's own agent and starts it with the NoaCG tools |
| `src/shell-path.mjs` | On a Mac and Linux, the folders of programs that only the person's shell knows |
| `src/looks.mjs` | Which graphic the agent saw a picture of |
| `src/programs.mjs` | Ends every program that an agent left running |
| `src/brought.mjs` | The settings in a project's folder that would start programs with an agent or with Git, and its links that lead out of it |
| `src/log.mjs` | The log that a person can add to a report. It takes single words and numbers only, never a text |
| `app/place.mjs` | Where the window was, how large, and how large everything in it is |
| `app/right-click.mjs` | What the right mouse button offers |
| `src/newer.mjs` | Whether a newer version is out, or this one was withdrawn |
| `src/update.mjs` | Fetches a newer version on Windows, and starts its installer when Creator closes |
| `src/ours.mjs`, `src/trusted-root.json` | Whether an installer was made by the release workflow of this repository |
| `src/page.mjs` | Keeps a copy of the page of noacg.studio that checks graphics, for when the site cannot be reached |
| `app/watch.mjs` | Ends a graphic that never answers again |
| `src/show.mjs` | The running order of a show: what a row means, what is missing, and what goes to Studio |
| `src/studio.mjs` | Plans a save to Studio and adds exactly what was shown |
| `src/stage.mjs` | The previews of a project's graphics |
| `src/handedit.mjs` | A text, typeface or size written into a graphic's files, and nothing else |
| `src/tune.mjs` | The values that Tune changes, and the way back to how a graphic was made |
| `app/ui/tune.mjs`, `app/ui/alike.mjs` | Tune in the window: which values stand there at once, and colors that are nearly the same as one choice |
| `src/own.mjs` | What a person brings, for the window: files, tables, templates, earlier projects |
| `src/material.mjs` | The project's folder `material`, and what the agent is told about it |
| `src/tables.mjs` | Spreadsheets and Google Sheets, and which row fills which fields |
| `src/showbook.mjs` | The one Excel file with the words of all graphics of a project |
| `src/starts.mjs` | Kits, packages and projects of earlier test versions, made into graphics |
| `src/basics.mjs`, `src/basics/` | Basics, the plain set that lies in Creator itself: its parts, its looks, and how they become graphics |
| `app/ui/basics.mjs` | Draws its small pictures in the colors that the person tries |
| `src/zip.mjs` | Reads a ZIP from outside within limits, before anything of it is written |
| `src/elsewhere.mjs` | Templates for SPX and CasparCG, OGraf graphics and HTML pages that were not made with NoaCG: how they are found, what stays out, and how they go out again |
| `src/plays.mjs` | Plays such a template the way an SPX server, an OGraf player or CasparCG does, and reads its fields |
| `src/listen.mjs` | Finds the fields of a page that does not name them: sends values and hears what becomes of them |
| `src/serve.mjs` | Serves its files as they are |
| `app/outside.mjs` | The same in the window: its fields and buttons, and a try out of sight |
| `src/dictate.mjs` | Starts the computer's own dictation |
| `src/shared/` | Studio's spreadsheet readers, kits, rundown checks and the code that plays an animation, made by `node scripts/build-shared.mjs`. Not edited by hand |

Everything that changes a project goes through `history.turn()`. An agent's message and the `noacg
validate` after it are one turn, so they are one step. A change by another program becomes a step of
its own, and an undo that meets one keeps it and stops, so that the window can tell the person first.
What another program changes during an agent's turn cannot be told apart from the agent's work.
The agent is told about both with its next message.
`.git` is left alone. The newest 200 steps are kept.

## What a person brings

A Photoshop file stays where it is: its layers, its finished picture and a report come into `material` as a folder.
So does a page of an Illustrator file, and of a PDF that the person wants as a graphic: a closed window reads it
(`app/pages.mjs`), with no way out to the internet or the disk. One that it cannot read well comes as the PDF itself,
and the agent makes the graphic anew from its look. Any other PDF is a document.
Files that are added, dropped or pasted are copied into `material` in the project, so undo and every
agent know them. A table is kept there as CSV. `material/data.json` says which graphic follows which
table and row, in the form that `src/material.mjs` tells the agent, so an agent can connect a graphic
too. Where a table came from is only in Creator's own notes: a project folder names no Google Sheet.

A refresh changes the fields whose cells changed. A row that a person chose is found by the name in it, so the
graphic stays with the same player when the ranks change. A number beside the name tells two of one name apart,
and finds a name that was corrected. A connection that an agent wrote to a rank alone stays with the rank, and
the window says when another name has it. When the row is gone or there twice, the graphic stays as it was and the window says so. A text that a person
changed by hand stays.

What counts for the whole project, such as "team names always in capitals", stands in `material/rules.md`,
one rule on each line. An agent writes it there when the person clearly means it to last, and the person changes
it under Style. The rules go to the agent with every message. Rules that came with a folder from elsewhere count
only after the person agrees to them.

Transcribe writes what is said into the message, and sends nothing. On Windows and Linux Creator does it
itself, after a download of about 480 MB that the person asks for (`src/speech.json`). The other way is
the computer's own dictation, and the only one on macOS: Transcribe presses the Windows key and H, or
starts dictation on macOS. Windows does this with Microsoft's own online service.

## Basics

Eight plain graphics with invented names. Each one has a page and styles of its own in `src/basics`, and
`graphics.mjs` holds its fields and movement. `shared.css`, `shared.js` and `player.js` go into every one
of them. What plays an animation, and the countdown, are NoaCG's own (`src/shared`). After a change, make the set in its three looks and run `noacg validate` on it.

The very first start opens it as a finished show, `My first show`. Later it stands first under Templates
and on the canvas of an empty project. In Tune a color changes in every graphic that has the same color
under the same variable name, as one step, and a tick turns that off. It is the same for graphics that an
agent made.

## The log

`log.txt` in Creator's own folder, and `log-before.txt` when it was full, for a person who reports a fault. Nothing
sends it. The privacy text promises that it holds no messages, names or files, so `src/log.mjs` writes a value only
when it is in its list for that place, `KNOWN`. Everything else becomes `?`, also one short word: a project can be
called "Cup". A new value has to be added there. Of an error it keeps the kind and the places in Creator's own code,
not the words.

When the page of the window dies, it loads again. The trial start of an update never does that, and it reads and
writes neither the log nor the place of the window: a version that fails has to fail there.

## Closing, and files that a person keeps

What the disk refuses waits in `src/workbench.mjs` and goes along with the next write. `end()` tries it once more, can
be asked again, and says whether everything is saved. Until then `src/closing.mjs` asks "Try again" or "Close anyway".
A computer that shuts down is never held up.

An export goes through `replaceWhole` in `src/history.mjs`, or through `cli/src/wholeFile.ts` when the command writes it:
whole beside the earlier file, then in its place. Never write straight to a path that a person chose.

## Updates

At each start Creator reads the public list of releases on GitHub. On Windows the button Update fetches the
new installer, and it runs when the person closes Creator. A switch in the settings, off at first, does the
same without the button. On a Mac and Linux the button opens the download page: macOS checks an unsigned
program again after every change, and the Linux package belongs to the computer's administrator.

- An installer runs only with a proof beside it that `release-creator.yml` made it on `main` of this
  repository. Every Creator out there compares that name, so renaming the workflow, the branch or the
  repository ends the updates of all of them. A person then gets the download page.
- The new version is unpacked beside the old one and has to start once, hidden (`--trial-start`), before the
  two folders change places. Whatever goes wrong before that leaves the old version as it was.
  When the second change of names fails, the old folder goes back at once, or at the next start of Windows
  (`RunOnce`). After three tries, or five that met files in use, the person gets the download page.
- Never publish a version that writes a newer undo history without a way back. The old program may return.
- `src/trusted-root.json` holds the public keys of Sigstore. When they change there, fetch the file again
  before the next release, from a version that still trusts the old ones.
- `npm run test:update` walks through what the window says. `test/update.mjs` makes real updates on one of
  GitHub's Windows computers, and is part of `release-creator.yml`.

## Traps

- Without a mode, both adapters start in one that approves by itself. The session sets the asking
  mode and refuses to go on without it.
- Codex sends a short permission request. What it is about was told when the tool call began.
- In Codex, a no ends the whole turn.
- Codex can ask something and go on. An answer that comes after its turn would make its adapter start a
  turn by itself, outside of undo. So the session answers the form empty at once and sends the person's
  answer as the next message.
- In Auto an agent reviews its own steps and sends no question for most of them, so nothing may depend on
  Creator being asked. The agent's shell gets a `NOACG_CREDENTIALS_DIR` that can never hold a sign-in.
- An agent can fall back from its auto mode to one that accepts every edit, and tell it only as a mode
  change. The session sets the asking mode then, and the window says that this agent has no Auto here.
- A project's folder can hold programs for an agent to start: hooks, tool servers, plugins. Codex
  hears that the folder is not trusted. Antigravity has no
  such choice, so the person is asked first. The same goes for Git's settings, which an agent uses by looking. `npm run test:stranger` tries it with the real Codex. Inside
  another agent's session that program leaves out hooks, so the test makes a clean environment.
- The graphic and its fields load again when files change, in any order. `app/frames.mjs` puts the graphic
  back on air when it was on air before.
- On Windows, Codex asks before every command, even to read a project file, until its own protection
  is set up. Without a choice by the person, the test turns on the light form for its conversation.
- What a person's own agent settings allow never reaches this program. The receipt counts such calls.
- Grok names no modes over ACP. Creator tells it at the start, and at each change, that it may not approve everything
  (`ownModes` in `src/agents.mjs`). Without that a person's own settings count, which can approve everything. It also
  reads the settings of Claude Code, one of which approves everything in spite of that, so those are left out (`env`).
- Grok can decide by itself to make a plan first. It then changes no file until the plan is approved in its own window,
  also in later turns. Creator approves it, and takes it out of that when it begins and before each turn.
- A message to Grok that begins with "/" is a command to its program, and `/always-approve` turns all questions off.
  Creator puts words of its own before such a message (`hasCommands`).
- OpenCode has no mode that asks. Creator brings one as an agent of its own (`openCode` in `src/agents.mjs`), with a new
  name for each start, because the person's settings for the same name would be mixed in. What that agent does not name
  does not exist for it: no commands, no tools of other servers or files. OpenCode finds what to ask about a command by
  the names of commands in it, and a line without one, such as `> file`, ran without a question.
- Since its version 2, OpenCode keeps the answer "always" for later starts, and a person can have given it in OpenCode's
  own window. Creator's settings turn that off, so there each question is asked anew. That version also takes other
  arguments (`later` in `src/agents.mjs`), and some of its commands leave a server running unless they say `--standalone`.
- OpenCode tells of its modes among its settings, not as modes. It leaves the arguments of a NoaCG tool out of its
  question and tells them a moment later, so Creator waits up to two seconds. Outside the project it asks twice: for the
  folder and then for the change. A no ends the turn.
- OpenCode runs what `.opencode` in a project's folder holds, whatever is set, so Creator asks first. Its own free
  models come before a model that the person connected, so Creator asks once in a project before one of those is used.
- What an organisation sets for OpenCode on its computers counts after Creator's settings. It can turn on formatters and
  plugins, but not change what Creator's agent may do.
- Try OpenCode and Grok again with `node test/programs.mjs` at each new version that Creator is made for.
- Grok reports every tool of a tool server as `UseTool`, and gives its model the pictures of a tool.
- Antigravity reports every tool of a tool server as the command `call_mcp_tool`.
- Antigravity saves the pictures of a tool as files and only names them. The model gets a picture when
  it opens the file, so the name alone does not count as a look.
- The ACP library leaves out parts of a message that it does not know. `call.raw` holds them.
- Electron has no speech recognition of its own: the one of Chrome needs Google's keys.
- On Linux a file that replaced another one can escape the preview's watcher, so `src/stage.mjs` looks too.
- npm installs the ready part of `koffi` only on its own system. `package-window.mjs` unpacks it by hand.
- An adapter can report the sign-in a moment after the start.
- What the program says during a press of the mouse is drawn after it (`app/ui/bridge.mjs`). Otherwise the
  button can move away between down and up, and the press is lost.
- `noacg validate` also renews the generated parts of a package, so two moments are compared by
  validated copies.

- The previews differ only in their port, so all graphics would share one process. `app/watch.mjs` asks for one each.

## Which agents

Creator works with Codex, Antigravity, Grok and OpenCode on the person's own account, and with Claude on the person's own
Anthropic API key. A program by somebody else may not offer Claude sign-in or run on a person's Claude plan, so nothing here
does. `test/agents.test.mjs` keeps the source so. A project that worked with Claude in an earlier build opens whole and asks
who goes on (`choose` in `src/workbench.mjs`).

Claude with a key:

- `src/own-key.mjs` keeps the key and checks it with a free request. `src/claude.mjs` starts Claude Code with a short list
  of variables, folders of its own and none of the settings of the person or the project. The start stops when Claude Code
  reports any other sign-in than that key.
- Settings of a company count in Claude Code whatever Creator does. `src/company.mjs` reads them and lets only a short list
  of harmless ones through. `src/claude-first.mjs` looks again with Anthropic's own reader, in the process of the adapter.
- Anthropic's own packages may not come with Creator, so `package-window.mjs` takes them out, and `src/part.mjs` gets them
  at the person's press, with the version and checksum of `package-lock.json`.
- The limit counts from the start of Claude Code, so each message gets a new start of the same conversation.
- Claude Code has no way to hide the key from commands on Linux without another program.
- Try it at each new version: `node test/claude-program.mjs <folder>` runs the real Claude Code against a stand-in for
  Anthropic, with a made-up key.

## The agent test

A program without an interface that checks whether Codex, Antigravity, Grok and OpenCode can make and
change a graphic in a lasting conversation.

```sh
node src/main.mjs check  # finds the agents and starts each one, sends no message
node src/main.mjs run    # the whole test, uses your subscriptions, asks first
```

`run` sends about 10 messages to each agent, 13 at most. It never passes on an API key, and it stops
before the first message when an agent says that it is not signed in with a subscription. The files,
`result.html` and `receipt.json` end up in `NoaCG agent test` in the home folder. The receipt holds
no account names, but look at it before you pass it on.

### How it works

| File | What it does |
| --- | --- |
| `src/agents.mjs` | Finds the person's own agent programs, checks versions, cleans the environment |
| `src/session.mjs` | One conversation over ACP, with a named state for every way it can end |
| `src/policy.mjs` | What an agent may do without a question |
| `src/photoshop.mjs` | Has `noacg psd` read a Photoshop file, puts its layers into `material`, and says what is not as it was |
| `app/pages.mjs`, `app/pdf/`, `src/pages.mjs` | The closed window that turns a page of an Illustrator or PDF file into a drawing with live texts, and the look at what it gives |
| `src/pictures.mjs` | Whether a picture reached the agent, and what it changed after seeing one |
| `src/ask.mjs` | Shows a question to the person, with everything the agent told about it |
| `src/trial.mjs` | The steps and what must be true after each |
| `src/check.mjs`, `src/files.mjs` | The program's own checks of the files, never the agent's word |

The rule: edits inside the project and NoaCG tools on places inside the project go ahead. Links are
followed first, and dot folders such as `.claude` do not count as inside. Everything else is a
question, `noacg save` and `noacg pack` too, because they can send work to a library. While a graphic
is made, the person at the computer answers in the window. In the later steps the test answers.

`node scripts/package-windows.mjs <folder>` makes a folder with the agent test for Windows that needs nothing installed
except the agents.

## License

**Apache-2.0**, see [LICENSE](LICENSE), unlike NoaCG Studio itself, which is AGPL-3.0. The files in
`src/shared/` are copies of Studio's code, and these copies are Apache-2.0 too. The programs that come with
the window keep their own licences: `scripts/licences.mjs` collects them for the installer.
