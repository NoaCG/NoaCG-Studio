# Agent test for NoaCG Creator

Phase 1 of [NoaCG Creator](../docs/work-specs/creator/spec.md): a program without an interface that
checks whether Claude Code, Codex and Antigravity can make and change a NoaCG graphic in a lasting
conversation. Each runs as the person's own installed and signed-in program.

```sh
npm ci --omit=optional   # without the copies of the agents that the adapters bring
node src/main.mjs check  # finds the agents and starts each one, sends no message
node src/main.mjs run    # the whole test, uses your subscriptions, asks first
npm test                 # against a stand-in agent, no account and no browser
npm run test:programs    # the real Claude Code and Codex programs with a pretend model, no account
```

`run` sends about 10 messages to each agent, 13 at most. It never passes on an API key, and it stops
before the first message when an agent says that it is not signed in with a subscription. The files,
`result.html` and `receipt.json` end up in `NoaCG agent test` in the home folder. The receipt holds
no account names, but look at it before you pass it on.

## How it works

| File | What it does |
| --- | --- |
| `src/agents.mjs` | Finds the person's own agent programs, checks versions, cleans the environment |
| `src/session.mjs` | One conversation over ACP, with a named state for every way it can end |
| `src/policy.mjs` | What an agent may do without a question |
| `src/pictures.mjs` | Whether a picture reached the agent, and what it changed after seeing one |
| `src/ask.mjs` | Shows a question to the person, with everything the agent told about it |
| `src/trial.mjs` | The steps and what must be true after each |
| `src/check.mjs`, `src/files.mjs` | The program's own checks of the files, never the agent's word |

The rule: edits inside the project and NoaCG tools on places inside the project go ahead. Links are
followed first, and dot folders such as `.claude` do not count as inside. Everything else is a
question, `noacg save` and `noacg pack` too, because they can send work to a library. While a graphic
is made, the person at the computer answers in the window. In the later steps the test answers.

## The window's own parts

Phase 3 builds the window on the parts above. These have no interface either.

| File | What it does |
| --- | --- |
| `src/projects.mjs` | The projects on disk: ordinary folders with graphics. What Creator remembers is kept elsewhere |
| `src/history.mjs` | Undo and redo of a whole project, large media included, also after a restart |
| `src/conversation.mjs` | What the window shows of a conversation: messages, what the agent did, checks and open questions |
| `src/explain.mjs` | A permission question in plain words |

Everything that changes a project goes through `history.turn()`. An agent's message and the `noacg
validate` after it are one turn, so they are one step. A change by another program becomes a step of
its own, and an undo that meets one keeps it and stops, so that the window can tell the person first.
What another program changes during an agent's turn cannot be told apart from the agent's work.
The agent is told about both with its next message.
`.git` is left alone. The newest 200 steps are kept.

## Traps

- Without a mode, both adapters start in one that approves by itself. The session sets the asking
  mode and refuses to go on without it.
- Codex sends a short permission request. What it is about was told when the tool call began.
- In Codex, a no ends the whole turn.
- On Windows, Codex asks before every command, even to read a project file, until its own protection
  is set up. Without a choice by the person, the test turns on the light form for its conversation.
- What a person's own agent settings allow never reaches this program. The receipt counts such calls.
- Antigravity reports every tool of a tool server as the command `call_mcp_tool`.
- Antigravity saves the pictures of a tool as files and only names them. The model gets a picture when
  it opens the file, so the name alone does not count as a look.
- The ACP library leaves out parts of a message that it does not know. `call.raw` holds them.
- Claude Code reports its sign-in a moment after the start.
- `noacg validate` also renews the generated parts of a package, so two moments are compared by
  validated copies.

`node scripts/package-windows.mjs <folder>` makes a folder for Windows that needs nothing installed
except the agents.
