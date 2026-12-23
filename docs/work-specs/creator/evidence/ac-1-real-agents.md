# AC-1: the three real agents

Two runs of the test program in `creator/` on one owner Windows 10 computer, 2026-12-23, Node
24.24.0, `noacg` 0.13.0. Every agent was the official program, installed and signed in by its user.

| Agent | Connection | Mode | Recorded by the program | After reading the saved evidence | Time |
| --- | --- | --- | --- | --- | --- |
| Claude Code 2.1.330 | claude-agent-acp 0.119.2 | `default` | 9 of 9 | 9 of 9 | 3 min 33 s |
| Codex 0.179.0 | codex-acp 2.17.0 | `read-only` | 9 of 9 | 9 of 9 | 4 min 36 s |
| Antigravity 1.6.3, second run | its own | `default` | **8 of 9** | 9 of 9 | 8 min 49 s |

The steps: starts and asks first; makes a graphic, looks at it and corrects it; changes one label
and nothing else; continues the conversation after a restart; refuse; allow; no answer; cancel; lost
and back. The program ran `noacg validate` and compared the files itself.

## Antigravity

**First run, 7 of the 8 steps that ran.** It reports every tool of a tool server as the command
`call_mcp_tool`. The test did not recognise its NoaCG calls and asked about them, and the answer given
was no. No graphic was made, and the label step was left out. The second run used the test program
with one added rule for this form.

**Second run, 8 of 9.** The program recorded "the agent got 0 picture(s)" and "changed between two
pictures: nothing". Everything else in that step held: one graphic, valid, with the right label.
Both facts rest on one count, and the count was wrong:

- Antigravity saves the pictures of a tool as files, and the tool's result only names them. Its model
  sees a picture when it opens the file with a call of its own.
- The conversation that Antigravity saved shows nine such calls while the graphic was made, each
  finished and answered with a JPEG picture. After the seventh it changed the HTML, the CSS and the
  JavaScript, asked for new pictures and opened two of them.
- The pictures before and after that change differ as described: one wide panel became a narrower
  panel in two shades.

The recorded result stays 8 of 9. The reading of the saved conversation supports 9 of 9, which the
owner took as the result.

## What was changed because of it, and how that was checked

No agent was run again. Checked by `npm test` in `creator/` with stand-in agents:

- `call_mcp_tool` is recognised for the NoaCG tool only. Another server, another tool, a place
  outside the project, `save` and `pack` are still questions.
- A picture counts when it is inside a result, or when the agent opened a picture file and the answer
  says that it got the picture. A request for a picture, a result that names a saved file, a failed
  read, a list of files and an answer without any sign do not count. Nothing that Antigravity's
  `call_mcp_tool` returns counts, because its model has to open the picture first. A picture made
  before a change, or at a time that cannot be told, does not count as a look at that change.
- The saved order of the second run, replayed, gives nine pictures and three corrected files. Without
  the calls that open a picture it gives none.
- The ACP library leaves out parts of a result that it does not know, a picture without its data
  among them. The program now reads the message before that.

## Limits

- The messages that Antigravity sent over the connection were not kept, so the exact form of its
  picture result is not known. The likely forms are covered. The receipt now records the form of each
  call about a picture: field names, and whether it spoke of an image or an error. The next real run
  should settle it.
- Codex can also open a picture file with a tool of its own. Its connection reports that when it
  starts and never how it ended, so that does not count. Its NoaCG pictures come inside the result.
- What a model really saw cannot be observed, for any agent. The proof is what its program delivered.
- Antigravity does not report how it is signed in. Its user confirmed it.
- One brief, one computer, one run that counts for each agent. This shows that it works, not how often.
- The clean computer was a build machine at GitHub (Windows Server) with nobody signed in: the
  folder for Windows starts there, finds the NoaCG tools and says that no agent is signed in. A clean
  computer of a new user is part of AC-7.
- The graphics were judged by still pictures only, and the owner reported them as good enough for a
  school news show. Movement and playout were not judged.
