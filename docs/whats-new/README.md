# What's new and the roadmap

The notes behind two public pages: `/whats-new` (one file per update here) and `/roadmap`
(`roadmap.md` here, placed by `docs/GOALS.md`). The landing page shows the newest update's post (its whole
list when it has none) and each of the roadmap's Now items with its first bullet. All three are generated at build as the same plain list, a heading per topic
and its bullets beneath; nothing is copied into HTML by hand.

## Writing an update

About twice a week, only the biggest changes, so a visitor can tell in a minute what moved.

1. `npm run whats-new:draft` prints what landed on `origin/main` since the newest update, grouped
   by topic, plus what the CLI and Bridge changelogs already say for users. It is raw material:
   most of it is internal and stays out.
   Take over what waits in `docs/whats-new/next.md`: bullets written with their change, under their
   topic. Check each is still true, move it into the update, and remove it there. No page shows that file.
2. Write `docs/whats-new/<YYYY-MM-DD>.md`, named for the day you write it:

   ```
   ## Playout and Bridge

   - Timed cues: Set how long a graphic stays on air and what happens when the timer ends.
   - Safer rundown editing: Undo and redo rundown changes without affecting the current output.

   ## Editor and templates

   - Custom drawing: Draw shapes and lines and edit their points, curves, fill and stroke.

   ## AI workflows

   - Easier setup: NoaCG MCP is in the official MCP Registry, and the Claude Code plugin
     installs with one command.
   ```

   Very, very short: a reader should get the whole update from the labels alone.

   - Three topics, in this order, the parts of NoaCG worked on all the time:
     - **Playout and Bridge**: the NoaCG playout system (productions, rundowns, the control
       panel, output, exports to other playout systems) and NoaCG Bridge.
     - **Editor and templates**: the editor, SVG import, templates and kits.
     - **AI workflows**: the CLI, the MCP server, and the plugins for Claude Code and Codex.

     Leave out a topic with nothing big in it; never write it empty.
   - Each bullet is a label of at most 4 words, a colon, then one sentence (two at most) of at
     most 18 words. The pages show the label in bold. A wrapped bullet continues on a line
     indented two spaces.
   - At most 5 bullets a topic and 12 an update.
   - Say what changed for the user, in plain words: what they can now do, or what no longer goes
     wrong. Not the pull request title, not how it was built.
   - Only what is true and public today: check each claim against the current state in
     `docs/GOALS.md`. A CLI or Bridge change counts once that version is released.
   - No pull request numbers, file paths, code names, internal plan or row names, people,
     partners, customers, shows or dates, nothing from `docs/private/`, no hype words, no
     exclamation marks and no em dashes.
3. Open the update with a short post, above the first topic. It is what most people read: the page
   folds the list beneath it under "Everything in this update".

   ```
   # Your agent can prepare the whole show

   ![What the picture shows](/whats-new/2026-12-25.png)

   Tell your agent what the show needs. It makes the graphics and puts them in a rundown, in show order.

   [Use NoaCG with your agent](/agents)
   ```

   - One headline of at most 9 words, one picture, one paragraph of at most 60 words, one link.
   - Pick the one change a visitor would most want to try, and show the real thing: a graphic or a
     screenshot, saved as `public/whats-new/<YYYY-MM-DD>.png`, about 1100 pixels wide.
   - If people must do something before their next show, the paragraph says so too: the list is folded.
4. `npm run check:whats-new` refuses what breaks these rules, with the line and the reason. The
   build runs it too, so an update that fails it cannot ship.

## The roadmap

`roadmap.md` says each GOALS outcome in plain words; GOALS decides whether it shows under Now,
Next or Later. `npm run check:roadmap` fails when the two disagree, and the file's own preamble
says how to fix each case.
