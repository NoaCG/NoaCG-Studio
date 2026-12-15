# AC-1: the preview is offered, and starts only when wanted

2026-12-15, cloud session. Clean Claude Code sessions (`claude -p`, resumed for each later turn)
in empty folders outside this repository, with only the product skill loaded
(`--plugin-dir cli/plugin`, this branch) and `noacg` pointing at this branch's CLI and this
checkout's dev server. The variables that mark a cloud session were removed from each run's
environment, so the agent was not told it was remote; it could still guess that from the machine.

## Plain request

**"Make a lower third for our guest, Anna Berg, economist."** The agent scaffolded, designed,
validated and zipped the strap. No `noacg preview` command ran. Its report ended with one line:
"I can also open a live preview where you can press Take and Out and see it move."

**Then "Yes, open the live preview."** It added two sliders to `:root`, validated, and ran
`noacg preview ./guest-strap --open`. It gave the address and four short bullets on what the page
offers (Play and Stop, typing and Update, the Tune tab, clicking a part to point at it).

## Asked to watch

**"Make a lower third for our guest, Anna Berg, economist. Show me as you build."** It ran
`noacg scaffold`, said "The folder exists, so I'm starting the live preview now", and ran
`noacg preview ./guest-strap --open` before reading the sources. After the first validate it
said where the preview was and what to do there, in three sentences: press Play, type into the
fields, use the Tune sliders, click a part and say what to change.

**Then "Make the name a little bigger."** It read `noacg preview status`, changed the CSS,
validated, and said the change was showing in the preview at the same address
(`http://127.0.0.1:4310/`). No second preview was started.

## Result

In Claude Code all four parts of AC-1 hold: a plain request gets no preview and one offer line,
a request to watch starts it as soon as the folder exists, a yes to the offer starts it then, and
a later change reuses the running preview.

## Not run here

The same runs in the Codex app need the owner's machine. They belong to the AC-4 walk
(`evidence/ac-4-codex-app.md`).
