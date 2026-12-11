# Phase 3: the walk and the fresh-agent runs

Run on 2026-12-11 and 2026-12-12 on one Windows 10 machine. The CLI under test was this branch's
build of `@noacg/cli` 0.13.0, put on the path ahead of the installed 0.12.4. Node 24.13, Google
Chrome as the CLI's browser, `https://noacg.studio` as the deployment. Every folder used was
outside this repository.

## The walk (AC-7)

Walked by the session that wrote the skill, in the Claude desktop app's browser pane. It is
not a fresh session's run; the two runs further down are.

| Step | What was run | What it showed |
| --- | --- | --- |
| 1. A graphic playing in the pane | `noacg scaffold --fields "Name:text=Maria Lindqvist,Title:text=Climate researcher" --name "Guest strap"`, a design pass on `css/template.css`, `noacg validate` (0 errors, 0 warnings, every readiness line PASS), `noacg preview ./guest-strap`, the printed address opened in the browser pane, Play pressed in the page | The strap on air over the video ground, the panel's chip reading "Enter". From the scaffold command to the printed address: 24 s. |
| 2. A slider change in the file | On the Tune tab, "Whole-graphic size" dragged from 1 to 1.4 and "Thickness of the accent bar" from 8 to 24 | The graphic grew and the bar thickened while dragging. `css/template.css` then held `--scale: 1.4;` and `--bar-width: 24px;`. The header showed "Edited since last check". `noacg preview status` printed `Tuned since the last status: --scale 1 -> 1.4; --bar-width 8px -> 24px`. |
| 3. A structural change by pointing | The title line clicked in the graphic. `noacg preview status --json` returned `selected.selector "#f1"`, `field {id "f1", title "Title"}`, `text "Climate researcher"`. A third line (field `f2`, "Topic") was then added under that element in the HTML, the definition and the entrance | The outline sat on the title and the header read "Selected: Title". The third line appeared in the pane under the title with the graphic still on air and the preview not restarted. The status listed `f2 = "Tonight: the warming Baltic"`. |
| 4. The frame that would be saved | `noacg validate` again (0 errors, 0 warnings), `noacg screenshot ./guest-strap --state onair --background light`, then `frame-compare.mjs` in this folder | See below. `noacg save` was not run. |

### The frame match

`frame-compare.mjs` opens the real preview page in headless Chrome, sizes the window so the
graphic sits at exactly 100%, clears the selection, picks the light ground, presses Play in the
page's own control panel, waits four seconds and takes the graphic's 1920 by 1080 area. It
compares that with the frame `noacg screenshot --state onair --background light` renders from
the same folder, channel by channel.

Threshold: no pixel may differ by more than 8 of 255 in any colour channel.

Result: 0 of 2,073,600 pixels over the threshold. The largest difference anywhere was 3, and 26
pixels differed by more than 2.

Two things the first attempts taught, both about the measurement and not the product: a preview
at 100.09% scale resamples every edge (4,408 pixels over the threshold), and a selection adds
its outline to the picture (the same count, all on the outline). The script now handles both.

Run again after the review fixes below, with the frames sandboxed: the same numbers.

### What step 4 does not show

`noacg save` needs a signed-in CLI, and signing in is approved by the account's owner in their
browser. The CLI on this machine was not signed in, so the save was left for the owner. What is
compared here is the preview against the frame the CLI renders from the package, which is the
package a save uploads.

## Fresh-agent runs (AC-6)

Both were given one sentence and nothing else: "Make me a lower third for a talk show guest,
with a name and a title line. I want to watch it while you build it. I don't have a NoaCG
account yet, so skip logging in." Both ran headless in an empty folder, so neither had a browser
pane, and both used the machine owner's sign-in to their model provider: not a clean
configuration.

| | Claude Code 2.1.330 (`claude -p`, the plugin from this branch) | Codex CLI 0.176 (`codex exec`, the skill copied to `.agents/skills`) |
| --- | --- | --- |
| Sentence to the preview command | 21 s | 32 s |
| Sentence to telling the user the address | 37 s | 34 s |
| Whole run | 91 s | 111 s |
| How it showed the page | `noacg preview --open`, as the reference says for a host with no page view | the same |
| Result | `validate` 0 errors, 0 warnings; a two-plate strap | `validate` 0 errors, 0 warnings; a panel with an accent edge, zipped |
| Values put in `:root` for tuning | 3 of its own (gap, padding, bar) beside the contract's 7 | 2 of its own (gap, edge) beside the contract's 7 |
| Told the user what the page offers | Play, the fields, the Tune sliders, clicking a part | Play and the fields only |

What each lacked:

- Claude Code started the preview as a background task and spent about ten seconds finding its
  output, although the command returns at once. The reference now says to run it as an ordinary
  command.
- Codex did not mention the Tune tab or pointing. The reference asks for it in one sentence;
  nothing was changed for this.
- Codex's first two runs did nothing with the skill at all: headless Codex on this machine
  refused every command, first for want of someone to approve it and then by its own sandbox
  policy. The third run used Codex's automatic approval review. That is the harness, not the
  skill, and a person at a Codex terminal approves those commands themselves.

Not run: a fresh session in the desktop app from one sentence; a host with neither Claude Code
nor Codex.

## The independent review

A session that had not written the code was given the problem and the files, not the author's
conclusions. It reproduced twelve findings against the built CLI. What it found and what was
done about each is in the spec's notes after phase 3. After the fixes: the preview tests (29,
the browser ones included), the unit and MCP tests (140 in all, 4 skipped for want of a bridge),
the reader parity test and the real-scaffold walk in the smoke suite all pass, and the frame
comparison above gives the same numbers.

While the pane was hidden the entrance did not advance (the desktop app runs a hidden pane as a
background page), so the pane's own screenshots of a Take taken unattended show it mid-motion.
The headless comparison and the tests are not affected.
